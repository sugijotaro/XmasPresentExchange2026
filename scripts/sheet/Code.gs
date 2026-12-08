/**
 * セントラルプレゼント交換2026 管理表（Google スプレッドシート）用の Apps Script。
 *
 * 管理表の「拡張機能 → Apps Script」に、このファイルの中身をそのまま貼り付けて保存する。
 * シートを開き直すと、メニューに「🎁 プレゼント交換」が出る。
 *
 * 振り分けはこのスプレッドシートの中だけで行う。名前を外部に送ることはない。
 *
 * ルール（scripts/assign.py と同じ考え方）
 * - 輪（学生 / 学生以外）ごとに別々に振り分ける。輪をまたいでは渡さない。
 * - 自分には当たらない。全員がちょうど1回渡して、1回もらう。
 * - 各輪は1つの輪でつながる（A→B→C→…→A）。2人だけで渡し合う組はできない。なので各輪3人以上。
 * - なるべく、よく入る時間帯が重なる人に渡す。
 * - 去年と同じ「渡す→もらう」の組は使わない。
 * - 条件を全部満たせないときは、時間帯が重ならない組を最小限だけ許す。去年と同じ組はそれでも使わない。
 */

var SHEET_MEMBERS = 'メンバー';
var SHEET_LAST_YEAR = '去年の組み合わせ';
var SHEET_RESULT = '振り分け結果';
var SHEET_JSON = '対応表JSON';

var RINGS = ['学生', '学生以外'];
var SHIFTS = ['朝', '昼', '夜'];

// 重み。去年と同じ組は実質禁止、時間帯が重ならない組は1本ごとに1点。
var COST_NO_OVERLAP = 1;
var COST_LAST_YEAR = 10000;

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🎁 プレゼント交換')
    .addItem('振り分けを実行', 'runAssignment')
    .addItem('assignments.json をダウンロード', 'downloadJson')
    .addToUi();
}

// ---------------------------------------------------------------- 読み込み

function normalizeId(value) {
  return String(value == null ? '' : value)
    .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
    .replace(/[\s　\-－‐]/g, '');
}

function isChecked(value) {
  return value === true || String(value).toUpperCase() === 'TRUE';
}

/** メンバーシートを読み、参加する人だけを返す。不備があれば例外を投げる。 */
function loadMembers(ss) {
  var sheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!sheet) throw new Error('「' + SHEET_MEMBERS + '」シートが見つかりません');
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error('「' + SHEET_MEMBERS + '」シートにまだ誰も入っていません');

  // A:パートナーID B:名前 C:輪 D:朝 E:昼 F:夜 G:不参加
  var rows = sheet.getRange(2, 1, lastRow - 1, 7).getValues();
  var members = [];
  var errors = [];
  var seen = {};

  rows.forEach(function (row, i) {
    var line = i + 2;
    var id = normalizeId(row[0]);
    var name = String(row[1] == null ? '' : row[1]).trim();
    var ring = String(row[2] == null ? '' : row[2]).trim();
    if (!id && !name) return; // 空行
    if (isChecked(row[6])) return; // 不参加にチェックがある人は外す

    var shift = [];
    for (var s = 0; s < SHIFTS.length; s++) if (isChecked(row[3 + s])) shift.push(SHIFTS[s]);

    if (!id) errors.push(line + '行目: パートナーIDがありません');
    else if (seen[id]) errors.push(line + '行目: パートナーID ' + id + ' が ' + seen[id] + '行目と重複しています');
    if (!name) errors.push(line + '行目: 名前がありません');
    if (RINGS.indexOf(ring) < 0) errors.push(line + '行目: 輪（学生 / 学生以外）を選んでください');
    if (shift.length === 0) errors.push(line + '行目: よく入る時間帯を1つ以上チェックしてください');

    if (id && !seen[id]) seen[id] = line;
    members.push({ id: id, name: name, ring: ring, shift: shift });
  });

  if (errors.length) {
    throw new Error('メンバーシートに不備があります:\n' + errors.slice(0, 15).join('\n') +
      (errors.length > 15 ? '\nほか ' + (errors.length - 15) + ' 件' : ''));
  }
  return members;
}

/** 去年の組み合わせを "渡した人ID>もらった人ID" の集合で返す。 */
function loadLastYear(ss) {
  var pairs = {};
  var sheet = ss.getSheetByName(SHEET_LAST_YEAR);
  if (!sheet || sheet.getLastRow() < 2) return pairs;
  sheet.getRange(2, 1, sheet.getLastRow() - 1, 2).getValues().forEach(function (row) {
    var giver = normalizeId(row[0]);
    var receiver = normalizeId(row[1]);
    if (giver && receiver) pairs[giver + '>' + receiver] = true;
  });
  return pairs;
}

// ---------------------------------------------------------------- 振り分け

function overlaps(a, b) {
  for (var i = 0; i < a.shift.length; i++) if (b.shift.indexOf(a.shift[i]) >= 0) return true;
  return false;
}

function edgeCost(giver, receiver, lastYear) {
  var cost = 0;
  if (!overlaps(giver, receiver)) cost += COST_NO_OVERLAP;
  if (lastYear[giver.id + '>' + receiver.id]) cost += COST_LAST_YEAR;
  return cost;
}

function cycleCost(order, cost) {
  var n = order.length;
  var total = 0;
  for (var i = 0; i < n; i++) total += cost[order[i]][order[(i + 1) % n]];
  return total;
}

function shuffle(arr) {
  for (var i = arr.length - 1; i > 0; i--) {
    var j = Math.floor(Math.random() * (i + 1));
    var t = arr[i]; arr[i] = arr[j]; arr[j] = t;
  }
  return arr;
}

/** 輪の並び（members の添字の列）を返す。order[i] が order[i+1] に渡す。焼きなましで総コストを最小化する。 */
function solve(members, lastYear) {
  var n = members.length;
  var cost = members.map(function (a, i) {
    return members.map(function (b, j) { return i === j ? 1e9 : edgeCost(a, b, lastYear); });
  });
  var restarts = 20;
  var steps = 40000;
  var best = null;
  var bestCost = Infinity;

  for (var r = 0; r < restarts && bestCost > 0; r++) {
    var order = shuffle(members.map(function (_, i) { return i; }));
    var cur = cycleCost(order, cost);
    var temp = 2.0;
    for (var step = 0; step < steps && cur > 0; step++) {
      var i = Math.floor(Math.random() * n);
      var j = Math.floor(Math.random() * (n - 1));
      if (j >= i) j++;
      if (i > j) { var t = i; i = j; j = t; }
      var cand = order.slice();
      if (Math.random() < 0.5) {
        cand[i] = order[j]; cand[j] = order[i]; // 2人を入れ替える
      } else {
        cand.splice(j, 0, cand.splice(i, 1)[0]); // 1人を別の位置へ動かす
      }
      var c = cycleCost(cand, cost);
      if (c <= cur || Math.random() < Math.exp((cur - c) / Math.max(temp, 1e-6))) {
        order = cand; cur = c;
      }
      temp = 2.0 * (1 - step / steps) + 0.01;
    }
    if (cur < bestCost) { best = order.slice(); bestCost = cur; }
  }
  return best;
}

function verify(order, n) {
  var sorted = order.slice().sort(function (a, b) { return a - b; });
  for (var k = 0; k < n; k++) if (sorted[k] !== k) throw new Error('検証エラー: 全員がちょうど1回ずつ入っていません');
  if (n < 3) throw new Error('検証エラー: 3人未満の輪です');
}

// ---------------------------------------------------------------- メニュー

function runAssignment() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  try {
    var resultSheet = ss.getSheetByName(SHEET_RESULT);
    if (resultSheet.getLastRow() > 1) {
      var ans = ui.alert('振り分けをやり直しますか？',
        '前回の振り分け結果は上書きされ、組み合わせは毎回変わります。\nすでに相手を発表していたら、やり直さないでください。',
        ui.ButtonSet.OK_CANCEL);
      if (ans !== ui.Button.OK) return;
    }

    var members = loadMembers(ss);
    var lastYear = loadLastYear(ss);

    var rows = [];
    var mapping = {};
    var summary = [];
    var noOverlap = 0;

    RINGS.forEach(function (ring) {
      var group = members.filter(function (m) { return m.ring === ring; });
      if (group.length === 0) return;
      if (group.length < 3) throw new Error('「' + ring + '」の輪が ' + group.length + '人です。1つの輪にするには3人以上必要です');

      var order = solve(group, lastYear);
      verify(order, group.length);

      var n = group.length;
      var ringNoOverlap = 0;
      for (var i = 0; i < n; i++) {
        var g = group[order[i]];
        var r = group[order[(i + 1) % n]];
        if (lastYear[g.id + '>' + r.id]) {
          throw new Error('「' + ring + '」の輪で、去年と同じ組を避けた振り分けが作れませんでした。去年の組み合わせシートを確認してください');
        }
        var ok = overlaps(g, r);
        if (!ok) ringNoOverlap++;
        rows.push([ring, i + 1, g.id, g.name, g.shift.join('|'), r.id, r.name, r.shift.join('|'), ok ? '○' : '×']);
        mapping[g.id] = r.name;
      }
      noOverlap += ringNoOverlap;
      summary.push('・' + ring + ': ' + n + '人' + (ringNoOverlap ? '（時間帯が重ならない組 ' + ringNoOverlap + '組）' : ''));
    });

    if (rows.length === 0) throw new Error('参加する人がいません');

    // 結果を書く
    if (resultSheet.getLastRow() > 1) resultSheet.getRange(2, 1, resultSheet.getLastRow() - 1, 9).clearContent();
    resultSheet.getRange(2, 1, rows.length, 9).setNumberFormat('@').setValues(rows);

    var sortedMapping = {};
    Object.keys(mapping).sort().forEach(function (k) { sortedMapping[k] = mapping[k]; });
    var json = JSON.stringify(sortedMapping, null, 2) + '\n';
    var jsonSheet = ss.getSheetByName(SHEET_JSON);
    jsonSheet.getRange('B1').setValue(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm'));
    jsonSheet.getRange('B2').setValue(json);

    ui.alert('振り分けができました',
      summary.join('\n') + '\n\n' +
      (noOverlap ? '黄色の行は時間帯が重ならない組です（条件をすべて満たす組み合わせが無かったため）。\n' : '全員、時間帯が重なる相手に渡します。\n') +
      '去年と同じ組はありません。\n\n「振り分け結果」シートで確認してから、assignments.json をダウンロードしてください。',
      ui.ButtonSet.OK);
    resultSheet.activate();
  } catch (e) {
    ui.alert('振り分けできませんでした', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

function downloadJson() {
  var ui = SpreadsheetApp.getUi();
  var json = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_JSON).getRange('B2').getValue();
  if (!json) {
    ui.alert('まだ振り分けていません', '先に「振り分けを実行」をしてください。', ui.ButtonSet.OK);
    return;
  }
  // JSON を HTML に安全に埋め込む（</script> などを壊さないように < をエスケープ）
  var embedded = JSON.stringify(String(json)).replace(/</g, '\\u003c');
  var html = HtmlService.createHtmlOutput(
    '<div style="font-family:sans-serif;font-size:14px;line-height:1.7">' +
    '<p>ボタンを押すと <b>assignments.json</b> を保存します。<br>サーバーの <code>data/assignments.json</code> に置いてください。</p>' +
    '<p><a id="dl" download="assignments.json" style="display:inline-block;padding:8px 16px;background:#00704a;color:#fff;border-radius:6px;text-decoration:none">assignments.json を保存</a></p>' +
    '<p style="color:#666;font-size:12px">実名入りのファイルです。GitHub などにはアップロードしないでください。</p>' +
    '</div>' +
    '<script>var data=' + embedded + ';' +
    'document.getElementById("dl").href=URL.createObjectURL(new Blob([data],{type:"application/json"}));</script>'
  ).setWidth(420).setHeight(220);
  ui.showModalDialog(html, '対応表のダウンロード');
}
