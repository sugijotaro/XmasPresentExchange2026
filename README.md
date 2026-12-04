# XmasPresentExchange2026
セントラルプレゼント交換2026🎁

目黒セントラルスクエア店のパートナー向け、プレゼント交換会の案内ページです。
見た目はスターバックス公式の「Merry & Meet Holiday Bingo Party」のページを元にしています（ログイン・会員登録・共有・計測などの機能はすべて外し、どこにも情報を送らない静的ページにしています）。

パートナーIDを入力して「抽選マシンをまわす」を押すと、自分がプレゼントを渡す相手が表示されます。照合はブラウザの中だけで行います。

## ファイル構成

```
index.html                 ページ本体
assets/css/index.css       元ページのCSS（画像パスだけ書き換え）
assets/css/reset.css       元ページのCSS
assets/css/central.css     このサイト用の追加CSS
assets/js/central.js       相手の表示と抽選演出
assets/images/             画像（看板・OGP・favicon は今年用に作り直したもの）
data/assignments.json      対応表（リポジトリにあるのはダミー）
scripts/assign.py          振り分けスクリプト
scripts/sample/            CSV の見本（ダミー）
```

## 名前データの扱い

**実名はこのリポジトリにコミットしません。** リポジトリの `data/assignments.json` はダミー（ID `100001`〜`100008`）です。
GitHub Pages 版はダミーのまま動作確認用として使い、本番はオーナーが用意する別のサーバーで公開するときに本番の対応表を差し込みます。

`.gitignore` で `private/` と `*.csv`（見本を除く）を除外しています。

### 対応表の形式

`data/assignments.json`（UTF-8）:

```json
{
  "渡す人のパートナーID": "渡す相手の名前",
  "100001": "ダミー そら"
}
```

画面には「◯◯ さん」と表示されます（名前に「さん」は付けない）。

## 振り分けの作り方

Python 3（標準ライブラリのみ）で動きます。

1. メンバー一覧を `private/members.csv` に置く（UTF-8。Excel なら「CSV UTF-8」で保存）

   | 列 | 内容 |
   | --- | --- |
   | `partner_id` | パートナーID |
   | `name` | 表示する名前（「さん」は付けない） |
   | `shift` | よく入る時間帯。`朝` `昼` `夜` から当てはまるものを `|` 区切りで（目安: 朝=開店〜11時、昼=11〜17時、夜=17時〜閉店） |

   ```csv
   partner_id,name,shift
   100001,すたば たろう,朝|昼
   100002,めぐろ はなこ,夜
   100003,せんとら じろう,昼|夜
   ```

2. （任意）去年の組み合わせを `private/last_year.csv` に置く（`giver_id,receiver_id` = 去年渡した人とその相手のID）

3. 実行する

   ```sh
   python3 scripts/assign.py private/members.csv --last-year private/last_year.csv
   ```

   - `private/assignments.json` … サイト用の対応表
   - `private/assignments_check.csv` … 確認用の一覧（誰→誰、時間帯が重なるか）

   `--seed 2026` のように種を指定すると同じ結果を再現できます。

振り分けのルール:

- 自分には当たらない。全員がちょうど1回渡して1回もらう
- 全員が1つの輪でつながる（2人だけで渡し合う組はできない）
- 渡す相手はシフトの時間帯（朝・昼・夜）が1つ以上重なる人
- 去年と同じ「渡す→もらう」の組は使わない
- 全部を満たす輪が作れないときは、時間帯が重ならない組を最小限だけ許し、その組を表示する

見本で試す:

```sh
python3 scripts/assign.py scripts/sample/members.sample.csv --last-year scripts/sample/last_year.sample.csv --out private/sample.json
```

## 本番サーバーへのデプロイ

静的ファイルを置けるサーバーならどこでも動きます（サーバー側の処理は不要）。

1. 上の手順で `private/assignments.json` を作る
2. このリポジトリの `index.html`・`assets/`・`data/` をサーバーの公開ディレクトリにそのままコピーする
3. サーバー上の `data/assignments.json` を `private/assignments.json` で上書きする
   ```sh
   # 例: rsync で配置する場合
   rsync -av --exclude '.git' --exclude 'private' --exclude 'scripts' ./ user@example.com:/var/www/xmas2026/
   rsync -av private/assignments.json user@example.com:/var/www/xmas2026/data/assignments.json
   ```
4. ブラウザで開き、自分のIDで相手が出ること・存在しないIDで「見つかりません」になることを確認する

注意:

- `data/assignments.json` は公開ディレクトリに置くので、URL を知っている人は中身（IDと名前の一覧）を直接開けます。URL は LINE グループの中だけで共有してください。`index.html` には検索エンジン避け（`noindex`）を入れてあります。
- 会が終わったらサーバーの `data/assignments.json` を削除するかダミーに戻してください。
- LINE などで共有したときのサムネイル（OGP）を出すには、`index.html` の `og:image` を公開URLの絶対パス（例: `https://example.com/xmas2026/assets/images/ogp-central.jpg`）に書き換えてください。

## ローカルで確認する

`fetch` を使うので、ファイルを直接開くのではなく簡易サーバーで開きます。

```sh
python3 -m http.server 8000
# http://localhost:8000/ を開き、ID 100001 などで試す
```
