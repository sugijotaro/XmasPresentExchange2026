/**
 * セントラルプレゼント交換2026 管理表（Google スプレッドシート）用の Apps Script。
 *
 * 管理表の「拡張機能 → Apps Script」に、このファイルの中身をそのまま貼り付けて保存する。
 * シートを開き直すと、メニューに「🎁 プレゼント交換」が出る。
 *
 * 振り分けはこのスプレッドシートの中だけで行う。名前を外部に送ることはない。
 * （外から読むのは、去年のサイトの対応表 LAST_YEAR_URL だけ）
 *
 * ルール（scripts/assign.py と同じ考え方）
 * - 輪（学生 / 学生以外）ごとに別々に振り分ける。輪をまたいでは渡さない。
 * - 自分には当たらない。全員がちょうど1回渡して、1回もらう。
 * - 各輪は1つの輪でつながる（A→B→C→…→A）。2人だけで渡し合う組はできない。なので各輪3人以上。
 * - なるべく、よく入る時間帯が重なる人に渡す。
 * - 「去年の組み合わせ」シートの組（渡す→もらう）は使わない。
 * - 「交換しない組」シートで指定した人同士（パートナーID、または名前に含まれる文字で指定）は、どちら向きにも渡さない。
 * - 条件を全部満たせないときは、時間帯が重ならない組を最小限だけ許す。去年の組・交換しない組はそれでも使わない。
 */

var SHEET_GUIDE = '使い方';
var SHEET_MEMBERS = 'メンバー';
var SHEET_LAST_YEAR = '去年の組み合わせ';
var SHEET_NG = '交換しない組';
var SHEET_RESULT = '振り分け結果';
var SHEET_JSON = '対応表JSON';

// 去年のサイトの対応表（{"渡した人のID": "もらった人の名前"}）
var LAST_YEAR_URL = 'https://web.sfc.keio.ac.jp/~t22445js/XmasPresentExchange2025/assets/partners.json';
var LAST_YEAR_MARK = '2025サイトから';

var RINGS = ['学生', '学生以外'];
var SHIFTS = ['朝', '昼', '夜'];

// 重み。去年の組・交換しない組は実質禁止、時間帯が重ならない組は1本ごとに1点。
var COST_NO_OVERLAP = 1;
var COST_FORBIDDEN = 10000;

var RESULT_HEADER = ['輪', '順番', '渡す人ID', '渡す人', '渡す人の時間帯', 'もらう人ID', 'もらう人', 'もらう人の時間帯', '時間帯が重なる'];
var CANDIDATE_BATCH = 4;
var CANDIDATE_MAX_DRAW = 10;
var CANDIDATE_PREFIX = '候補';

function onOpen() {
  SpreadsheetApp.getUi()
    .createMenu('🎁 プレゼント交換')
    .addItem('🎰 候補を1つ引く', 'drawOneCandidate')
    .addItem('🎰 候補をまとめて引く…', 'drawManyCandidates')
    .addItem('候補を採用する', 'adoptCandidate')
    .addItem('候補を全部消す', 'deleteAllCandidates')
    .addSeparator()
    .addItem('去年のサイトから組み合わせを取り込む', 'importLastYear')
    .addItem('振り分けを実行（候補を作らずに1回で決める）', 'runAssignment')
    .addItem('assignments.json をダウンロード', 'downloadJson')
    .addToUi();
}

// ---------------------------------------------------------------- 読み込み

function normalizeId(value) {
  return String(value == null ? '' : value)
    .replace(/[０-９]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xfee0); })
    .replace(/[\s　\-－‐]/g, '');
}

/** 名前の比較用。全角・半角をそろえ、空白を取る。 */
function normalizeName(value) {
  var s = String(value == null ? '' : value);
  if (s.normalize) s = s.normalize('NFKC');
  return s.replace(/[\s　・]/g, '').trim();
}

function isChecked(value) {
  return value === true || String(value).toUpperCase() === 'TRUE';
}

/** メンバーシートの行をすべて読む（不参加の人も含む）。 */
function readMemberRows(ss) {
  var sheet = ss.getSheetByName(SHEET_MEMBERS);
  if (!sheet) throw new Error('「' + SHEET_MEMBERS + '」シートが見つかりません');
  var lastRow = sheet.getLastRow();
  if (lastRow < 2) throw new Error('「' + SHEET_MEMBERS + '」シートにまだ誰も入っていません');
  // A:パートナーID B:名前 C:輪 D:朝 E:昼 F:夜 G:不参加
  return sheet.getRange(2, 1, lastRow - 1, 7).getValues();
}

/** メンバーシートを読み、参加する人だけを返す。不備があれば例外を投げる。 */
function loadMembers(ss) {
  var rows = readMemberRows(ss);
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

/**
 * 使ってはいけない組を { "渡す人ID>もらう人ID": 理由 } で返す。
 * 「去年の組み合わせ」シートの組と、「交換しない組」シートで指定した人同士（両方向）。
 */
function loadForbidden(ss, members) {
  var forbidden = {};

  var last = ss.getSheetByName(SHEET_LAST_YEAR);
  if (last && last.getLastRow() >= 2) {
    last.getRange(2, 1, last.getLastRow() - 1, 2).getValues().forEach(function (row) {
      var giver = normalizeId(row[0]);
      var receiver = normalizeId(row[1]);
      if (giver && receiver) forbidden[giver + '>' + receiver] = '去年と同じ組';
    });
  }

  var ng = ss.getSheetByName(SHEET_NG);
  if (ng && ng.getLastRow() >= 2) {
    // A列・B列には パートナーID（数字）か、名前に含まれる文字を書く
    var pick = function (value) {
      var id = normalizeId(value);
      if (/^\d+$/.test(id)) return members.filter(function (m) { return m.id === id; });
      var part = normalizeName(value);
      if (!part) return [];
      return members.filter(function (m) { return normalizeName(m.name).indexOf(part) >= 0; });
    };
    ng.getRange(2, 1, ng.getLastRow() - 1, 2).getValues().forEach(function (row) {
      var groupA = pick(row[0]);
      var groupB = pick(row[1]);
      groupA.forEach(function (x) {
        groupB.forEach(function (y) {
          if (x.id === y.id) return;
          forbidden[x.id + '>' + y.id] = '交換しない組';
          forbidden[y.id + '>' + x.id] = '交換しない組';
        });
      });
    });
  }
  return forbidden;
}

// ---------------------------------------------------------------- 振り分け

function overlaps(a, b) {
  for (var i = 0; i < a.shift.length; i++) if (b.shift.indexOf(a.shift[i]) >= 0) return true;
  return false;
}

function edgeCost(giver, receiver, forbidden) {
  var cost = 0;
  if (!overlaps(giver, receiver)) cost += COST_NO_OVERLAP;
  if (forbidden[giver.id + '>' + receiver.id]) cost += COST_FORBIDDEN;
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
function solve(members, forbidden) {
  var n = members.length;
  var cost = members.map(function (a, i) {
    return members.map(function (b, j) { return i === j ? 1e9 : edgeCost(a, b, forbidden); });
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

/** 輪ごとに振り分けて、結果シートの行（RESULT_HEADER の並び）と要約を返す。 */
function buildAssignment(members, forbidden) {
  var rows = [];
  var summary = [];
  var noOverlap = 0;

  RINGS.forEach(function (ring) {
    var group = members.filter(function (m) { return m.ring === ring; });
    if (group.length === 0) return;
    if (group.length < 3) throw new Error('「' + ring + '」の輪が ' + group.length + '人です。1つの輪にするには3人以上必要です');

    var order = solve(group, forbidden);
    verify(order, group.length);

    var n = group.length;
    var ringNoOverlap = 0;
    for (var i = 0; i < n; i++) {
      var g = group[order[i]];
      var r = group[order[(i + 1) % n]];
      if (forbidden[g.id + '>' + r.id]) {
        throw new Error('「' + ring + '」の輪で、去年の組・交換しない組を避けた振り分けが作れませんでした。' +
          '「' + SHEET_LAST_YEAR + '」「' + SHEET_NG + '」シートを確認してください');
      }
      var ok = overlaps(g, r);
      if (!ok) ringNoOverlap++;
      rows.push([ring, i + 1, g.id, g.name, g.shift.join('|'), r.id, r.name, r.shift.join('|'), ok ? '○' : '×']);
    }
    noOverlap += ringNoOverlap;
    summary.push(ring + ' ' + n + '人' + (ringNoOverlap ? '（重ならない組 ' + ringNoOverlap + '）' : ''));
  });

  if (rows.length === 0) throw new Error('参加する人がいません');
  return { rows: rows, summary: summary.join(' / '), noOverlap: noOverlap };
}

/** 結果の行を今の条件でチェックし、名前を含まない一行の要約を返す。 */
function describeRows(rows, forbidden) {
  if (!rows.length) return '（中身が空）';
  var counts = {};
  RINGS.forEach(function (ring) { counts[ring] = 0; });
  var noOverlap = 0;
  var lastYear = 0;
  var ng = 0;
  rows.forEach(function (row) {
    counts[row[0]] = (counts[row[0]] || 0) + 1;
    if (row[8] === '×') noOverlap++;
    var why = forbidden[normalizeId(row[2]) + '>' + normalizeId(row[5])];
    if (why === '去年と同じ組') lastYear++;
    if (why === '交換しない組') ng++;
  });
  var parts = RINGS.map(function (ring) { return ring + ' ' + counts[ring] + '人'; });
  var issues = [];
  if (noOverlap) issues.push('時間帯が重ならない組 ' + noOverlap);
  if (lastYear) issues.push('⚠ 去年と同じ組 ' + lastYear);
  if (ng) issues.push('⚠ 交換しない組 ' + ng);
  return parts.join(' / ') + ' … ' + (issues.length ? issues.join('、') : '✨ 条件をすべて満たす');
}

/** 結果の行から、サイト用の対応表 JSON（渡す人ID → もらう人の名前）を作る。 */
function rowsToJson(rows) {
  var mapping = {};
  rows.forEach(function (row) { mapping[String(row[2])] = String(row[6]); });
  var sorted = {};
  Object.keys(mapping).sort().forEach(function (k) { sorted[k] = mapping[k]; });
  return JSON.stringify(sorted, null, 2) + '\n';
}

/** 行を「振り分け結果」シートと「対応表JSON」シートに書く。 */
function writeFinalResult(ss, rows, label) {
  var resultSheet = ss.getSheetByName(SHEET_RESULT);
  if (resultSheet.getLastRow() > 1) resultSheet.getRange(2, 1, resultSheet.getLastRow() - 1, 9).clearContent();
  resultSheet.getRange(2, 1, rows.length, 9).setNumberFormat('@').setValues(rows);

  var jsonSheet = ss.getSheetByName(SHEET_JSON);
  jsonSheet.getRange('B1').setValue(Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy/MM/dd HH:mm') + (label ? '（' + label + '）' : ''));
  jsonSheet.getRange('B2').setValue(rowsToJson(rows));
  return resultSheet;
}

function confirmOverwrite(ui, ss) {
  if (ss.getSheetByName(SHEET_RESULT).getLastRow() <= 1) return true;
  var ans = ui.alert('振り分け結果を上書きしますか？',
    '「振り分け結果」と assignments.json が置き換わります。\nすでに相手を発表していたら、上書きしないでください。',
    ui.ButtonSet.OK_CANCEL);
  return ans === ui.Button.OK;
}

/** いまある「候補N」シートの番号を小さい順に返す。 */
function candidateNumbers(ss) {
  var re = new RegExp('^' + CANDIDATE_PREFIX + '(\\d+)$');
  return ss.getSheets().map(function (s) {
    var m = String(s.getName()).match(re);
    return m ? Number(m[1]) : null;
  }).filter(function (n) { return n !== null; }).sort(function (a, b) { return a - b; });
}

function readCandidateRows(sheet) {
  if (!sheet || sheet.getLastRow() < 2) return [];
  return sheet.getRange(2, 1, sheet.getLastRow() - 1, 9).getValues().map(function (row) {
    return row.map(function (v) { return String(v); });
  });
}

/** 名前の載っていない「使い方」シートに、全候補の要約を書いてそのシートを表示する。 */
function writeCandidateSummary(ss, forbidden) {
  var guide = ss.getSheetByName(SHEET_GUIDE);
  if (!guide) return [];
  var lines = candidateNumbers(ss).map(function (k) {
    return CANDIDATE_PREFIX + k + ': ' + describeRows(readCandidateRows(ss.getSheetByName(CANDIDATE_PREFIX + k)), forbidden);
  });
  guide.getRange('A26:A60').clearContent();
  guide.getRange('A26').setValue('候補の要約（' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'MM/dd HH:mm') + ' 時点の条件でチェック）').setFontWeight('bold');
  if (lines.length) guide.getRange(27, 1, lines.length, 1).setValues(lines.map(function (l) { return [l]; }));
  guide.activate();
  return lines;
}

// ---------------------------------------------------------------- メニュー

/** ガチャ: 候補を1つ引く。 */
function drawOneCandidate() {
  generateCandidates(1);
}

/** ガチャ: 引く数を聞いて、まとめて引く。 */
function drawManyCandidates() {
  var ui = SpreadsheetApp.getUi();
  var res = ui.prompt('候補をまとめて引く', '何個引きますか？（1〜' + CANDIDATE_MAX_DRAW + '）', ui.ButtonSet.OK_CANCEL);
  if (res.getSelectedButton() !== ui.Button.OK) return;
  var n = Number(normalizeId(res.getResponseText()));
  if (!(n >= 1 && n <= CANDIDATE_MAX_DRAW && Math.floor(n) === n)) {
    ui.alert('引けませんでした', '1〜' + CANDIDATE_MAX_DRAW + ' の数字を入れてください', ui.ButtonSet.OK);
    return;
  }
  generateCandidates(n);
}

/** 「候補N」シートを全部消す（振り分け結果と assignments.json はそのまま）。 */
function deleteAllCandidates() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  var nums = candidateNumbers(ss);
  if (!nums.length) { ui.alert('候補はありません', '', ui.ButtonSet.OK); return; }
  var ans = ui.alert('候補を全部消しますか？',
    CANDIDATE_PREFIX + nums.join('、' + CANDIDATE_PREFIX) + ' のシートを消します。\n採用済みの「振り分け結果」と assignments.json はそのまま残ります。',
    ui.ButtonSet.OK_CANCEL);
  if (ans !== ui.Button.OK) return;
  var guide = ss.getSheetByName(SHEET_GUIDE);
  if (guide) guide.activate();
  nums.forEach(function (k) { ss.deleteSheet(ss.getSheetByName(CANDIDATE_PREFIX + k)); });
  if (guide) guide.getRange('A26:A60').clearContent();
  SpreadsheetApp.flush();
  ui.alert('候補を消しました', '次に引く候補は「' + CANDIDATE_PREFIX + '1」からになります。', ui.ButtonSet.OK);
}

/** 案1の振り分けを count 回行い、続きの番号の「候補N」シートに書く。振り分け結果はまだ変えない。 */
function generateCandidates(count) {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  if (typeof count !== 'number') count = CANDIDATE_BATCH;
  try {
    var members = loadMembers(ss);
    var forbidden = loadForbidden(ss, members);
    var existing = candidateNumbers(ss);
    var start = existing.length ? existing[existing.length - 1] + 1 : 1;
    var made = [];

    for (var k = start; k < start + count; k++) {
      var result = buildAssignment(members, forbidden);
      var name = CANDIDATE_PREFIX + k;
      var sheet = ss.getSheetByName(name) || ss.insertSheet(name, ss.getSheets().length);
      sheet.setTabColor('#d9a61a');
      sheet.clear();
      sheet.getRange(1, 1, 1, 9).setValues([RESULT_HEADER])
        .setFontWeight('bold').setBackground('#d9a61a').setHorizontalAlignment('center');
      sheet.setFrozenRows(1);
      sheet.getRange(2, 1, result.rows.length, 9).setNumberFormat('@').setValues(result.rows);
      sheet.getRange(2, 1, result.rows.length, 9).setBackgrounds(result.rows.map(function (row) {
        var color = row[8] === '×' ? '#fff2cc' : null; // 時間帯が重ならない組は黄色
        return [color, color, color, color, color, color, color, color, color];
      }));
      made.push(name);
    }

    var lines = writeCandidateSummary(ss, forbidden);
    SpreadsheetApp.flush(); // ダイアログを閉じる前に「使い方」シートへ反映させる
    ui.alert((made.length === 1 ? made[0] : made[0] + '〜' + made[made.length - 1]) + ' を引きました',
      lines.join('\n') + '\n\n（「' + SHEET_GUIDE + '」シートにも同じ要約があります。⚠ の付いた候補は今の条件を満たしていません）' +
      '\n\n見比べて「候補を採用する」で選んでください。まだ振り分け結果と assignments.json は変わっていません。',
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('候補を作れませんでした', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

/** 選んだ候補を「振り分け結果」と assignments.json に反映する。 */
function adoptCandidate() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    var nums = candidateNumbers(ss);
    if (!nums.length) throw new Error('候補がありません。先に「🎰 候補を1つ引く」か「🎰 候補をまとめて引く」をしてください');
    var res = ui.prompt('候補を採用する', '何番の候補を使いますか？（' + nums.join(', ') + '）', ui.ButtonSet.OK_CANCEL);
    if (res.getSelectedButton() !== ui.Button.OK) return;
    var k = Number(normalizeId(res.getResponseText()));
    if (nums.indexOf(k) < 0) throw new Error(nums.join(', ') + ' のどれかを入れてください');

    var rows = readCandidateRows(ss.getSheetByName(CANDIDATE_PREFIX + k));
    if (!rows.length) throw new Error(CANDIDATE_PREFIX + k + ' は中身が空です');
    var forbidden = loadForbidden(ss, loadMembers(ss));
    var desc = describeRows(rows, forbidden);
    if (desc.indexOf('⚠') >= 0) {
      var ans = ui.alert('この候補は今の条件を満たしていません', desc + '\n\nそれでも採用しますか？', ui.ButtonSet.OK_CANCEL);
      if (ans !== ui.Button.OK) return;
    }
    if (!confirmOverwrite(ui, ss)) return;

    writeFinalResult(ss, rows, CANDIDATE_PREFIX + k + 'を採用');
    ss.getSheetByName(SHEET_GUIDE).activate();
    SpreadsheetApp.flush();
    ui.alert('候補' + k + 'を採用しました',
      '「振り分け結果」と assignments.json に反映しました。\n「assignments.json をダウンロード」で保存して、サーバーに置いてください。',
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('採用できませんでした', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

/**
 * 去年のサイトの対応表を読み、今年のメンバーと名前で突き合わせて「去年の組み合わせ」シートに書く。
 * 手で入れた行（メモが LAST_YEAR_MARK で始まらない行）は残す。結果は件数だけを表示する。
 */
function importLastYear() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();
  try {
    var res = UrlFetchApp.fetch(LAST_YEAR_URL, { muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) throw new Error('去年のデータを読めませんでした（HTTP ' + res.getResponseCode() + '）');
    var data = JSON.parse(res.getContentText('UTF-8'));

    // 今年のメンバー（不参加の人も含む）の 名前 → ID
    var byName = {};
    var allNames = [];
    var thisYearIds = {};
    readMemberRows(ss).forEach(function (row) {
      var id = normalizeId(row[0]);
      var name = normalizeName(row[1]);
      if (!id || !name) return;
      thisYearIds[id] = true;
      byName[name] = byName[name] && byName[name] !== id ? 'AMBIGUOUS' : id;
      allNames.push({ id: id, name: name });
    });

    function findId(rawName) {
      var name = normalizeName(rawName);
      if (!name) return { id: '', how: '名前が空' };
      if (byName[name] && byName[name] !== 'AMBIGUOUS') return { id: byName[name], how: '' };
      // 片方がもう片方を含む（あだ名・苗字の有無など）候補がちょうど1人なら使う
      var hits = name.length >= 2 ? allNames.filter(function (m) {
        return m.name.indexOf(name) >= 0 || name.indexOf(m.name) >= 0;
      }) : [];
      var ids = {};
      hits.forEach(function (h) { ids[h.id] = true; });
      var uniq = Object.keys(ids);
      if (uniq.length === 1) return { id: uniq[0], how: '部分一致' };
      return { id: '', how: uniq.length > 1 ? '同じような名前が複数' : '名前が見つからない' };
    }

    var stats = { total: 0, matched: 0, partial: 0, missing: 0, giverGone: 0 };
    var newRows = Object.keys(data).map(function (giverRaw) {
      stats.total++;
      var giver = normalizeId(giverRaw);
      var found = findId(data[giverRaw]);
      var memo = LAST_YEAR_MARK;
      if (!found.id) { stats.missing++; memo += '（' + found.how + ': ' + data[giverRaw] + '）'; }
      else if (found.how) { stats.partial++; stats.matched++; memo += '（' + found.how + ': ' + data[giverRaw] + ' → 確認してください）'; }
      else stats.matched++;
      if (!thisYearIds[giver]) { stats.giverGone++; memo += '（渡した人は今年のメンバーにいない）'; }
      return [giver, found.id, memo];
    });

    var sheet = ss.getSheetByName(SHEET_LAST_YEAR);
    var kept = [];
    if (sheet.getLastRow() >= 2) {
      kept = sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).getValues().filter(function (row) {
        var empty = !String(row[0]).trim() && !String(row[1]).trim();
        return !empty && String(row[2]).indexOf(LAST_YEAR_MARK) !== 0;
      });
      sheet.getRange(2, 1, sheet.getLastRow() - 1, 3).clearContent();
    }
    var all = kept.concat(newRows);
    if (all.length) sheet.getRange(2, 1, all.length, 3).setNumberFormat('@').setValues(all);

    var summary = '去年のデータ ' + stats.total + '件 → 相手が見つかった ' + stats.matched + '件（うち部分一致 ' + stats.partial +
      '）、見つからない ' + stats.missing + '件、渡した人が今年いない ' + stats.giverGone + '件';
    var guide = ss.getSheetByName(SHEET_GUIDE);
    if (guide) {
      guide.getRange('A24').setValue('去年の取り込み（' + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'MM/dd HH:mm') + '）: ' + summary);
      guide.activate();
    }
    SpreadsheetApp.flush();
    ui.alert('去年の組み合わせを取り込みました',
      summary + '\n\n「部分一致」「見つからない」の行は「' + SHEET_LAST_YEAR + '」シートのメモ欄に書いてあります。' +
      '必要ならもらった人IDを手で直してください。手で入れた行はそのまま残しています。',
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('取り込めませんでした', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

/** 候補を作らずに1回で決める。 */
function runAssignment() {
  var ui = SpreadsheetApp.getUi();
  var ss = SpreadsheetApp.getActiveSpreadsheet();

  try {
    if (!confirmOverwrite(ui, ss)) return;
    var members = loadMembers(ss);
    var result = buildAssignment(members, loadForbidden(ss, members));
    writeFinalResult(ss, result.rows, '');
    ss.getSheetByName(SHEET_GUIDE).activate();
    ui.alert('振り分けができました',
      result.summary + '\n\n' +
      (result.noOverlap ? '黄色の行は時間帯が重ならない組です（条件をすべて満たす組み合わせが無かったため）。\n' : '全員、時間帯が重なる相手に渡します。\n') +
      '去年の組・交換しない組は使っていません。\n\n「振り分け結果」シートで確認してから、assignments.json をダウンロードしてください。',
      ui.ButtonSet.OK);
  } catch (e) {
    ui.alert('振り分けできませんでした', String(e && e.message ? e.message : e), ui.ButtonSet.OK);
  }
}

function downloadJson() {
  var ui = SpreadsheetApp.getUi();
  var json = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET_JSON).getRange('B2').getValue();
  if (!json) {
    ui.alert('まだ振り分けていません', '先に「候補を採用する」か「振り分けを実行」をしてください。', ui.ButtonSet.OK);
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
