# 自治体AIダッシュボード

自治体のAI活用と自治体向けAIサービスの公開情報を毎朝集め、要約と一次ソースのリンクを表示するページです。閲覧にログインは要りません。

## 最初に知っておくこと

- リポジトリとページは誰でも見られます。`prompts/` と `site/` には、個人名・会社名・業務の事情を書かないでください。
- ページのURLには GitHub のユーザー名が入ります。本名や会社名を含まない名前にしてください。
- トークンとPINは、GitHub と Cloudflare の登録画面だけに入力します。ファイル・メール・チャットには貼らないでください。
- 画面の表記は、サービス側の変更で少し違うことがあります。

## A. ページを公開する（必須）

### A1. リポジトリを作る

1. https://github.com を開き、サインインする（なければ Sign up で作る）。
2. https://github.com/settings/emails を開き、「Keep my email addresses private」をオンにする。オフのまま画面からファイルを置くと、変更の記録にメールアドレスが公開される。
3. 右上の「＋」→「New repository」。
4. Repository name に `jichitai-ai`、「Public」を選び、README の追加をオンにして「Create repository」。

### A2. ページの公開方法を選ぶ

1. リポジトリの「Settings」→ 左の「Pages」。
2. 「Build and deployment」の Source で「GitHub Actions」を選ぶ。

### A3. Claude のトークンを登録する

1. PCで PowerShell を開き、次を実行する。ブラウザが開いたら承認する。

   ```powershell
   claude setup-token
   ```

2. 表示されたトークンをコピーする（有効期間は1年）。
3. リポジトリの「Settings」→「Secrets and variables」→「Actions」→「New repository secret」。
4. Name に `CLAUDE_CODE_OAUTH_TOKEN`、Secret にトークンを貼り、「Add secret」。

収集には Claude の契約の利用枠を使います。APIの課金はありません。

### A4. ファイルを置く

1. リポジトリの「Code」→「Add file」→「Upload files」。
2. エクスプローラーでこのフォルダ（`jichitai-ai`）を開き、中身をすべて選んで（Ctrl＋A）、ブラウザの枠にドラッグする。
3. `.github/workflows/daily-update.yml` が一覧にあることを確かめ、「Commit changes」。
4. 「Actions」を開き、`daily-update` に緑のチェックが付くまで待つ（1〜2分）。この回は公開だけを行う。

### A5. 表示と収集を確かめる

1. `https://（ユーザー名）.github.io/jichitai-ai/` を開く。会社PCではこのURLをブックマークする。
2. 「Actions」→ 左の「daily-update」→「Run workflow」→ 緑の「Run workflow」。
3. 10分ほどで緑のチェックが付き、ページの「最終更新」が変われば完了。

翌朝からは自動で動きます。開始は 6:43 です。GitHub の混雑で遅れる日があります。

## B. 更新ボタンの設定（使う場合だけ）

設定しなくても、閲覧と毎朝の更新は動きます。手動の更新は A5 の手順でもできます。

### B1. 起動専用のトークンを作る

1. GitHub の右上のアイコン →「Settings」→ 左の一番下「Developer settings」→「Personal access tokens」→「Fine-grained tokens」→「Generate new token」。
2. Token name は `dashboard-update`、Expiration は1年以内の日付。
3. Repository access は「Only select repositories」で `jichitai-ai` だけを選ぶ。
4. Permissions は「Actions」を「Read and write」にする。ほかは追加しない。
5. 「Generate token」を押し、表示されたトークンをコピーする。

### B2. Cloudflare に中継を作る

1. https://dash.cloudflare.com を開き、サインインする（無料プラン。支払い情報は不要）。
2. 左の「Storage & databases」→「Workers KV」→ 新規作成。名前は `dashboard-lock`。
3. 左の「Workers & Pages」→「Create」→ Hello World のひな形で Worker を作る。名前は `dashboard-update`。「Deploy」。
4. 「Edit code」を開き、元の内容を消して `worker/worker.js` の中身を貼り、「Deploy」。
5. Worker の「Bindings」→「Add binding」→「KV namespace」。変数名は `LOCK`、対象は `dashboard-lock`。
6. Worker の「Settings」→「Variables and Secrets」→「Add」で次の4つを登録し、「Deploy」。

| 種類 | 名前 | 値 |
|---|---|---|
| Text | `ALLOWED_ORIGIN` | `https://（ユーザー名）.github.io`（すべて小文字。末尾に `/` を付けない） |
| Text | `GITHUB_REPO` | `（ユーザー名）/jichitai-ai` |
| Secret | `GITHUB_TOKEN` | B1 のトークン |
| Secret | `UPDATE_PIN` | 自分で決めたPIN。10文字以上の英数字。ほかで使っていないもの |

### B3. ページとつなぐ

1. Worker の画面にある `https://dashboard-update.（名前）.workers.dev` をコピーする。
2. GitHub のリポジトリで `site/config.json` を開き、鉛筆のアイコンを押す。
3. `"workerUrl": ""` の `""` の中に貼る（末尾に `/` を付けない）。「Commit changes」。
4. 2分ほど待ってページを開き直し、「今すぐ更新」→ PIN を入力する。「状態：更新中」になれば完了。

会社のネットワークが workers.dev を止めている場合、会社PCではボタンだけが使えません。閲覧はできます。更新はスマホから押してください。

## 動かないとき

| 表示・状況 | 対応 |
|---|---|
| 認証に失敗しました | A3 をやり直す。Secret は同じ名前で「Update」する |
| 利用枠が上限に達したか、混雑しています | 数時間おいて更新する |
| GitHubに接続できません（更新ボタン） | B1 でトークンを作り直し、Cloudflare の `GITHUB_TOKEN` を更新する |
| この場所からは使えません（更新ボタン） | `ALLOWED_ORIGIN` の値が、ページのURLの先頭部分と同じか確かめる |
| PINの間違いが続いた | 15分待つ |
| 朝の更新が動かない | 「Actions」→「daily-update」を開く。「Enable workflow」が出ていれば押す |

収集に失敗した日は、前回までのデータを表示し、GitHub からメールが届きます（GitHub の通知設定による）。

## 年1回の作業

- `CLAUDE_CODE_OAUTH_TOKEN`（A3）と `GITHUB_TOKEN`（B1）を作り直して登録する。

## ファイルの役割

| ファイル | 役割 |
|---|---|
| `.github/workflows/daily-update.yml` | 毎朝の収集・検査・公開 |
| `prompts/collect.md` | 何を、どう集めるかの指示。集める内容を変えるときはここを直す |
| `scripts/collect.mjs` | Claude に収集を依頼する。使わせる機能は Web検索とページ取得だけ |
| `scripts/validate.mjs` | 記事のURLを開いて表題・公開日を照合し、合わないものを除く |
| `scripts/lib.mjs` | 収集と検査で共通の処理 |
| `scripts/test.mjs` | 動作確認（`node scripts/test.mjs`） |
| `site/index.html` | 画面 |
| `site/config.json` | 更新ボタンの接続先 |
| `site/data/` | 蓄積データ。`reports/` に日ごとの記録が残る |
| `worker/worker.js` | 更新ボタンの中継 |
