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
data/members.example.csv    メンバー一覧のひな形（ダミー）
data/last_year.example.csv  去年の組み合わせのひな形（ダミー）
scripts/assign.py           振り分けスクリプト
```

## 名前データの扱い

**実名はこのリポジトリにコミットしません。** リポジトリの `data/assignments.json` はダミー（ID `100001`〜`100008`）です。GitHub Pages は使わず、本番はオーナーが用意する別のサーバーで公開し、そのときに本番の対応表を差し込みます。

`.gitignore` で次を除外しています（`git status` に出てこなければ OK）。

- `data/members.csv`・`data/last_year.csv`（本物の CSV）
- `private/`（振り分け結果＝本番の対応表と確認用一覧）
- ひな形 `data/*.example.csv` 以外のすべての `*.csv`

## 本番の手順（CSV → 振り分け → 配置）

Python 3（標準ライブラリのみ）で動きます。

### 1. CSV を置く

ひな形をコピーして、中身を本物に書き換えます（UTF-8。Excel なら「CSV UTF-8」で保存）。

```sh
cp data/members.example.csv   data/members.csv
cp data/last_year.example.csv data/last_year.csv   # 去年の組み合わせがなければ不要
```

`data/members.csv`

| 列 | 内容 |
| --- | --- |
| `partner_id` | パートナーID |
| `name` | 表示する名前（「さん」は付けない） |
| `shift` | よく入る時間帯。`朝` `昼` `夜` から当てはまるものを `\|` 区切りで（目安: 朝=開店〜11時、昼=11〜17時、夜=17時〜閉店） |

`data/last_year.csv`（任意）: `giver_id,receiver_id` = 去年渡した人とその相手のパートナーID

### 2. 振り分けと対応表を作る

```sh
python3 scripts/assign.py data/members.csv --last-year data/last_year.csv
```

- `private/assignments.json` … 本番の対応表（サーバーに置くのはこれ）
- `private/assignments_check.csv` … 確認用の一覧（誰→誰、時間帯が重なるか）。サーバーには置かない

`--seed 2026` のように種を指定すると同じ結果を再現できます。去年の CSV がなければ `--last-year` ごと省きます。

振り分けのルール:

- 自分には当たらない。全員がちょうど1回渡して1回もらう
- 全員が1つの輪でつながる（2人だけで渡し合う組はできない）
- 渡す相手はシフトの時間帯（朝・昼・夜）が1つ以上重なる人
- 去年と同じ「渡す→もらう」の組は使わない
- 全部を満たす輪が作れないときは、時間帯が重ならない組を最小限だけ許し、その組を表示する

ひな形のまま試すこともできます:

```sh
python3 scripts/assign.py data/members.example.csv --last-year data/last_year.example.csv --out private/sample.json
```

### 3. 別サーバーに置く

静的ファイルを置けるサーバーならどこでも動きます（サーバー側の処理は不要）。サーバーに置くのは次の3つだけです。

| サーバー上の場所 | 置くもの |
| --- | --- |
| `index.html` | リポジトリの `index.html` |
| `assets/` | リポジトリの `assets/` |
| `data/assignments.json` | **`private/assignments.json`**（ダミーではなく本番の対応表） |

CSV・`private/` のほかのファイル・`scripts/` は置きません。

```sh
# 例: rsync で配置する場合
rsync -av index.html assets user@example.com:/var/www/xmas2026/
rsync -av private/assignments.json user@example.com:/var/www/xmas2026/data/assignments.json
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
- LINE などで共有したときのサムネイル（OGP）を出すには、`index.html` の `og:image` を公開URLの絶対パス（例: `https://example.com/xmas2026/assets/images/ogp-central.jpg`）に書き換えてください。

## ローカルで確認する

`fetch` を使うので、ファイルを直接開くのではなく簡易サーバーで開きます。

```sh
python3 -m http.server 8000
# http://localhost:8000/ を開き、ID 100001 などで試す
```
