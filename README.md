# XmasPresentExchange2026
セントラルプレゼント交換2026🎁

目黒セントラルスクエア店のパートナー向け、プレゼント交換会の案内ページです。
見た目はスターバックス公式の「Merry & Meet Holiday Bingo Party」のページを元にしています（ログイン・会員登録・共有・計測などの機能はすべて外し、どこにも情報を送らない静的ページにしています）。

パートナーIDを入力して「抽選マシンをまわす」を押すと、自分がプレゼントを渡す相手が表示されます。照合はブラウザの中だけで行います。

## ファイル構成

```
index.html                  ページ本体
assets/css/index.css        元ページのCSS（画像パスだけ書き換え）
assets/css/reset.css        元ページのCSS
assets/css/central.css      このサイト用の追加CSS
assets/js/central.js        相手の表示と抽選演出
assets/images/              画像（看板・OGP・favicon は今年用に作り直したもの）
data/assignments.json       対応表（リポジトリにあるのはダミー）
scripts/sheet/Code.gs       管理表（Google スプレッドシート）で振り分ける Apps Script
scripts/assign.py           予備: CSV から振り分ける Python スクリプト
data/members.example.csv    予備: メンバー一覧 CSV のひな形（ダミー）
data/last_year.example.csv  予備: 去年の組み合わせ CSV のひな形（ダミー）
```

## 名前データの扱い

**実名はこのリポジトリにコミットしません。** メンバー一覧はオーナーの Google ドライブにある管理表（スプレッドシート）だけで管理し、振り分けもその中で行います。リポジトリの `data/assignments.json` はダミー（ID `100001`〜`100008`）です。GitHub Pages は使わず、本番はオーナーが用意する別のサーバーで公開し、そのときに本番の対応表を差し込みます。

`.gitignore` で次を除外しています（`git status` に出てこなければ OK）。

- `data/members.csv`・`data/last_year.csv`（本物の CSV）
- `private/`（ダウンロードした本番の対応表などはここに置く）
- ひな形 `data/*.example.csv` 以外のすべての `*.csv`

## 本番の手順（管理表 → 振り分け → 配置）

学生だけの輪と学生以外の輪の、2つの輪で交換します。

### 1. 管理表に入力する

オーナーの Google ドライブにある「セントラルプレゼント交換2026 管理表」を開きます。

- **メンバー** シート: 1人1行で入力します。

  | 列 | 内容 |
  | --- | --- |
  | パートナーID | サイトで本人が入力するID（数字のみ）。わからない人は `900001` のような仮のIDを入れて本人に伝える |
  | 名前 | 表示する名前（「さん」は付けない） |
  | 輪 | `学生` / `学生以外` |
  | 朝・昼・夜 | よく入る時間帯にチェック（目安: 朝=開店〜11時、昼=11〜17時、夜=17時〜閉店） |
  | 不参加 | チェックすると振り分けから外れる（普通は空のまま） |
  | メモ | 自由メモ（振り分けには使わない） |
  | チェック | 自動で入力の不備を表示（すべて `OK` か `不参加` になればよい） |

- **去年の組み合わせ** シート（任意）: 去年の 渡した人ID → もらった人ID。この組は今年は使いません。
- **使い方** シート: 輪ごとの人数と入力の不備の数が出ます。

### 2. 振り分ける

初回だけ、管理表の「拡張機能 → Apps Script」を開き、`scripts/sheet/Code.gs` の中身を貼り付けて保存します。管理表を開き直すとメニューに「🎁 プレゼント交換」が出ます（初回の実行時に Google の承認画面が出るので許可します）。

1. 「🎁 プレゼント交換 → 🎰 候補を1つ引く」または「🎰 候補をまとめて引く…」（1回に1〜10個）… ガチャのように何度でも引ける。「候補1」「候補2」…シートに書かれ、「使い方」シートに各候補の要約が出る（黄色い行は時間帯が重ならない組）
2. 見比べて「🎁 プレゼント交換 → 候補を採用する」で番号を選ぶ … 「振り分け結果」と対応表に反映される
3. 「🎁 プレゼント交換 → assignments.json をダウンロード」で対応表を保存する

候補を作らずに1回で決めるときは「振り分けを実行」を使います。採用が終わったら「候補を全部消す」で候補シートを片づけられます。

「assignments.json をダウンロード」のボタンを自動操作で押すと保存されないことがあるので、ボタンは自分で押してください。

振り分けのルール:

- 輪（学生 / 学生以外）ごとに振り分け、輪をまたいでは渡さない
- 自分には当たらない。全員がちょうど1回渡して1回もらう
- 各輪は1つの輪でつながる（2人だけで渡し合う組はできない）。なので各輪3人以上必要
- 渡す相手はシフトの時間帯（朝・昼・夜）が1つ以上重なる人
- 去年と同じ「渡す→もらう」の組は使わない
- 全部を満たせないときは、時間帯が重ならない組を最小限だけ許す

振り分けは実行するたびに変わります。相手を発表したあとはやり直さないでください。

### （予備）CSV から振り分ける

管理表を使えないとき用です。Python 3（標準ライブラリのみ）で動きますが、**輪は1つだけ**です（学生・学生以外を分けるなら CSV を2つに分けて別々に実行し、出てきた JSON を1つにまとめます）。

```sh
cp data/members.example.csv data/members.csv          # 列: partner_id,name,shift（shift は 朝|昼 のように）
cp data/last_year.example.csv data/last_year.csv      # 任意。列: giver_id,receiver_id
python3 scripts/assign.py data/members.csv --last-year data/last_year.csv
# → private/assignments.json（対応表）と private/assignments_check.csv（確認用）
```

### 3. 別サーバーに置く

静的ファイルを置けるサーバーならどこでも動きます（サーバー側の処理は不要）。サーバーに置くのは次の3つだけです。

| サーバー上の場所 | 置くもの |
| --- | --- |
| `index.html` | リポジトリの `index.html` |
| `assets/` | リポジトリの `assets/` |
| `data/assignments.json` | **管理表からダウンロードした `assignments.json`**（ダミーではなく本番の対応表） |

CSV・`scripts/` などほかのファイルは置きません。

```sh
# 例: rsync で配置する場合
rsync -av index.html assets user@example.com:/var/www/xmas2026/
rsync -av ~/Downloads/assignments.json user@example.com:/var/www/xmas2026/data/assignments.json
```

置いたらブラウザで開き、自分のIDで相手が出ること・存在しないIDで「見つかりません」になることを確認してください。

### 対応表の形式

`assignments.json`（UTF-8）:

```json
{
  "渡す人のパートナーID": "渡す相手の名前",
  "100001": "ダミー そら"
}
```

画面には「◯◯ さん」と表示されます（名前に「さん」は付けない）。

### 注意

- `data/assignments.json` は公開ディレクトリに置くので、URL を知っている人は中身（IDと名前の一覧）を直接開けます。URL は LINE グループの中だけで共有してください。`index.html` には検索エンジン避け（`noindex`）を入れてあります。
- 会が終わったらサーバーの `data/assignments.json` を削除するかダミーに戻してください。
- 公開先は SFC CNS の `https://web.sfc.keio.ac.jp/~t22445js/XmasPresentExchange2026/`（CNS の `~/public_html/XmasPresentExchange2026/` に置く）。`index.html` の `og:url`・`og:image` はこの URL の絶対パスにしてあるので、公開先を変えるときは書き換える。

## ローカルで確認する

`fetch` を使うので、ファイルを直接開くのではなく簡易サーバーで開きます。

```sh
python3 -m http.server 8000
# http://localhost:8000/ を開き、ID 100001 などで試す
```
