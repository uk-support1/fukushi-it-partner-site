# ホームページ無料診断のしくみ

| 役割 | ファイル |
| --- | --- |
| 画面 | `homepage-check.html`・`assets/css/homepage-check.css`・`assets/js/homepage-check.js` |
| 採点（8つの軸） | `assets/js/homepage-check-engine.js` |
| 直すところごとの内容と金額 | `assets/js/homepage-check-offers.js` |
| 材料集めと履歴の記録 | `Code.gs`（Google スプレッドシートに付ける Apps Script） |

公式サイトは GitHub Pages（置いてあるファイルを配るだけ）のため、ほかのサイトを読みに行くことと、履歴の保存はできない。その2つを Apps Script が受け持つ。採点の基準を変えるときは `homepage-check-engine.js` だけを直せばよく、Apps Script の貼り直しは要らない。

## 残る履歴（「診断履歴」シート、1回の診断で1行）

日時、診断ID、調べたサイト、総合点、評価、各軸の点数、いちばんの課題、見せた提案（金額）、相談ボタン、メール申し込み、端末、状況。件数は「集計」シートに出る。

- 名前の入力欄はない（2026-12-27 上原さん決定）。調べた人が「誰か」は、この履歴だけでは分からない。メールで申し込まれると、同じ診断IDがメールにも入るので、行と結びつく。
- 履歴のスプレッドシートは共有しない。このリポジトリは公開なので、履歴や鍵をここに置かない。

## はじめかた（パソコンで1回だけ）

1. 新しいスプレッドシートを作る（例：「ホームページ診断の履歴」）。
2. 「拡張機能」→「Apps Script」を開き、最初からある文字を消して `Code.gs` の中身を貼り付け、保存する。
3. 上の関数の欄で `setup` を選んで「実行」。許可の画面は、自分のアカウントで許可する。「診断履歴」「集計」シートができる。
4. 右上の「デプロイ」→「新しいデプロイ」→ 種類「ウェブアプリ」。実行するユーザーは「自分」、アクセスできるユーザーは「全員」にして、デプロイする。
5. 出てきた URL（`https://script.google.com/macros/s/…/exec`）を、`homepage-check.js` の `ENDPOINT` に入れる。

表示速度も測るとき：Google Cloud で PageSpeed Insights API のキーを作り、Apps Script の「プロジェクトの設定」→「スクリプト プロパティ」に `PSI_KEY` の名前で入れる。キーがない間は、表示速度を除いた7つの軸で点数を出す。

## Code.gs を変えたとき（URLを変えずに入れかえる）

1. Apps Script のコードを全部消して、新しい `Code.gs` を貼り、保存する。
2. `setup` を選んで実行する（許可が増えたときは、ここで聞かれる。シートの中身は消えない）。
3. 「デプロイ」→「デプロイを管理」→ 鉛筆の印 → バージョンを「新バージョン」にして「デプロイ」。「新しいデプロイ」を選ぶとURLが変わるので選ばない。

相談した方への確認メールの文は、`Code.gs` の `mailBody` にある。

## 受付を始めるとき

- 金額は出す（2026-12-27 上原さん決定。3,000円・5,000円・お見積もり）。出さないときは `homepage-check.html` の `data-price` を `off` にする
- `ENDPOINT` を入れる
- `homepage-check.html` の `noindex` を外す
- `scripts/generate-blog.js` の `STATIC_PAGES` に追加する
- フッターの「無料相談・診断」に追加する（各HTMLと、`generate-blog.js`・`generate-course.js` のひな型）
- `privacy.html` の改定日を、公開する日に合わせる
