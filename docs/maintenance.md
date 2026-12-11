# 運用

デプロイ、設定、定期実行、監視、障害時の手順をまとめます。脅威と秘密の意味は [security.md](security.md) にあります。

台帳を正とし、サーバーは利用者のウォレットの鍵を持ちません。サーバー側が落ちても、払う・受け取る・安否 (圏外の QR) は端末だけで動き続けます。手順の優先度もこの前提で決めています。

## 本番の構成

- `https://xrp.eco` で動く Worker `eco` です (`void.config.ts` で `name: 'eco'`、`routes` に `xrp.eco` のカスタムドメイン、`preview_urls: true`)。ほかのホストは配信しません (下の「ホスト名」)。
- 使うもの (`void.lock.json` と `worker.config.json`):
  - D1 `void-db` (`DB`)
  - KV (`KV`)
  - R2 `void-storage` (`STORAGE`)
  - Durable Object `VOID_LIVE` (live 更新用)、`CallRoomWs` (通話シグナリング用)、`PAYMENT_CHANNEL_SESSION` (MPP Payment Channel の累積署名。単体テスト済みで、まだルートからは未接続)
  - Queue `eco-news-push` (`QUEUE_NEWS_PUSH`)
  - Workers AI (`AI`)
  - Rate Limiting の `RATE_WRITE` (namespace 8101)、`RATE_STRICT` (namespace 8102)、`RATE_READ` (namespace 8103)
- `VOID_LIVE` の binding とクラスのマイグレーション (`live-v1`) は、`void.config.ts` から消さないでください。消すと live 更新が止まります。
- 本番は今、既定の `XRPL_NETWORK=xrpl:testnet` で動いています。

## デプロイ

```sh
vp run deploy   # = vp run fbtee:all (翻訳の更新) と vp run art (画面の絵を public/art へ取得) のあと vp exec void deploy --platform cloudflare --atomic
```

### ホスト名

- 中身を配信するのは `xrp.eco` とプレビューの URL だけです。`workers_dev: true` の workers.dev のホストは、`AUTH_ORIGINS` の 2 番目以降に載っていれば、パスとクエリを保ったまま先頭のオリジンへ 308 で転送するだけです (`middleware/00.canonical-host.ts`)。台帳に書いた古い URI と共有済みのリンクを開けるようにするためです。
- `AUTH_ORIGINS` に載っているホストはすべて自サイトとして扱い、先頭のホストを台帳に書きます (検証用口座の `Domain` と DID の `URI`)。URL の `URI` を持つ判子 (固定できなかったときのもの) は、`AUTH_ORIGINS` に載るホストのものだけが判子として読まれます。載っているだけでは、そのホストは何も配信しません。
- ウォレットのパスキーと端末の保存はホスト名に結び付きます。別のホストで作ったウォレットは、作ったときに控えたバックアップ (Secret Numbers の数字など) で戻します。箱の口座も同じウォレットです。ログインのパスキーも同じです ([accounts.md](accounts.md#ホスト名とアカウント))。
- 動かさないもの: `ECO_APP` (`src/xrpl/app.ts`) と、台帳のメモ・署名メッセージの `xrp.eco/…` 識別子、User-Agent、`routes/api/openapi.json.ts` の例の URL。

この文書の `void …` は、リポジトリの依存の CLI です。グローバルに入れていなければ `vp exec void …` で呼びます。

- Void は必要なら Cloudflare にサインインし、資源を用意し、コミット済みのマイグレーションを当ててからデプロイします。
- D1 のマイグレーションを当てる前に、Void は復元点を保存し、`void db restore` のコマンドを出力します。控えておきます。
- `void project rollback` でコードを戻しても、マイグレーションは戻りません。
- `void.lock.json` の資源 ID はコミットします。
- `ECO_CHALLENGE_SECRET` は、デプロイより先に入れておきます。`env.ts` が必須にしているので、無いと Worker が起動しません。
- スキーマか auth の設定を変えたら:
  1. `vp run db:generate` を流す
  2. 出たマイグレーションを読んでコミットする
  3. デプロイする
- デプロイと push は所有者が決めます。

### デプロイ前の確認

デプロイの前に、次の順に確かめます。1〜4 は読み取りだけで、何も変えません。デプロイは所有者が決めます。そのリリースで足す秘密・マイグレーション・索引の作り直しは、`vp exec void db status` と `vp exec void secret list` で確かめます。

1. `git status` が clean で、main と同じコミットであること。
2. `vp install && vp run codegen`、`vp check`、`vp test`、`vp build` が通ること (`void deploy` も build しますが、先に失敗を見つけるため)。build の `.cloudflare/output/v1/workers/default/worker.config.json` の `triggers` に、3 つの cron 式 (relief の `* * * * *`、ledger の `*/2 * * * *`、periodic の `*/5 * * * *`) と `eco-news-push` Queue のトリガーが並ぶこと。
3. `vp exec void account login` (未ログインだと次の 2 つは `Not logged in` で止まる)。
4. `vp exec void db status` で、`pending` がこのリリースで流すマイグレーションだけであること。`vp exec void secret list` で、`ECO_CHALLENGE_SECRET` と、このリリースで足す秘密の名前があること (値は出ない)。
5. `vp run secrets:sync --dry-run` で、本番に足りない秘密の名前を見る。Turnstile の鍵が無いままデプロイすると、サインアップと faucet が 503 になる (下の「Void が作らない資源と本番の秘密」)。
6. `vp run deploy`。マイグレーション前の復元点 (`void db restore` のコマンド) を控える。
7. このリリースで索引の作り直しがあれば、下の「台帳の索引を作り直す」を流す。
8. `/status` に異常が出ていないことを見る。

#### 台帳の索引を作り直す

寄付の数え方 (`toFlows`) を変えても、反映されるのはこれから読む取引だけです。すでに `ledger_flow` にある行は前の数え方のまま残るので、デプロイのあとで 1 回、全部読み直させます。`void db execute --remote` は確認の質問が出ます。省くなら `--yes`。

1. デプロイして、新しい `toFlows` が動いていることを確かめる。
2. `vp exec void db execute --remote --file tools/reindex-ledger.sql` (`ledger_flow` と `rlusd_flow` を空にし、`campaign_ledger.indexedLedger` を 0 に戻す。3 文を 1 回で流す)。
3. `crons/ledger.ts` が 2 分ごとに 40 リクエストずつ読み直す。追いつくまで、一覧の合計と鶴の数が少なく出る。終わりは `vp exec void db execute --remote "SELECT COUNT(*) FROM campaign_ledger WHERE indexedLedger = 0"` が 0 になったとき。
4. 1 つの募金箱で、画面の合計と、台帳 (エクスプローラー) の入金から口座開設の入金を除いた合計が合うことを見る。

### Void が作らない資源と本番の秘密 (alchemy)

Worker 本体と、D1・KV・R2・Durable Object・Queue・rate limit・cron は `void deploy` が持ちます。`alchemy.run.ts` (stack `xrpeco-infra`) が作るのは、非本番の AI Gateway (本番は既存の `ai` を再利用)、Realtime の TURN 鍵、Turnstile の widget (`xrp.eco`、managed)、それに `ECO_CHALLENGE_SECRET`・`MATCH_SECRET`・`BETTER_AUTH_SECRET`・`TURNSTILE_E2E_TOKEN` の乱数 (`Random`、状態に保存され、作り直すまで同じ値) です。

スライド (`slides/`) も同じ stack の `Slides` です。本番の Worker 名は `eco-slides` で、独自ドメイン <https://slide.xrp.eco> に出します (ほかの stage は workers.dev のみ)。英語版を `/`、日本語版を `/ja/` で出します。ビルド (`slides/package.json` の `build:worker`) は `tools/demo/out/` の PDF を `dist/` に写すので、`infra:plan` や `infra:deploy` の前に `vp run slides:pdf` を流します (PDF はコミットしません)。

stack の名前は `xrpeco` にしません。`void deploy` は同じ状態ストアの `xrpeco/prod` に自分の状態 (`App`・`DB`・`KV`・`STORAGE`・`VoidBuild`・`output`) を置いています。同じ名前の stack を流すと、それらを「宣言から消えた資源」として扱い、`output` も上書きします。`xrpeco/prod` の行は消しません。

1. `vp run infra:plan` で差分を読み、所有者が `vp run infra:deploy` を流す (どちらも `--stage prod`)。
2. `vp run secrets:sync --dry-run` で、入れる名前と残す名前を見る。値は画面にもログにも出ません。
3. 所有者が `vp run secrets:sync` を流す。本番に無い名前だけを `void secret put` で入れ、値は stdin で渡します。本番にある名前は `--rotate NAME` を付けたときだけ上書きします。`MATCH_SECRET` を変えると開いているマッチングの口の答えが導けなくなり、`BETTER_AUTH_SECRET` を変えると全員がログアウトし、`ECO_CHALLENGE_SECRET` を変えると削除記録 (トゥームストーン) のキーが変わって、削除済みの安否や投稿の署名済みの写しを再投稿できるようになるからです。
4. Turnstile の鍵が本番に入る前にこの変更をデプロイすると、サインアップと faucet が 503 になります。順番は `infra:deploy` → `secrets:sync` → `deploy` です。

`AI_GATEWAY_ID` は既定の `ai` が本番の gateway と同じなので、入れません。本番の plan で TURN 鍵か Turnstile の widget を消す差分が出ると、`RemovalPolicy.protect` によって `ProtectedResource` で止まり、資源は消えません (`alchemy.run.ts:41,60`)。それでも宣言から外すときは、`vp exec alchemy state delete <行のパス>` でその行を状態から外してから流します (消えるのは状態の行だけで、クラウドの資源は残ります)。Worker・D1・KV・R2 は Void が管理するので、`alchemy.run.ts` には書きません。

#### TURN の鍵

Cloudflare は TURN 鍵の `key` (`CF_REALTIME_TURN_API_TOKEN`) を作ったときにしか返しません。alchemy は作ったときの値を状態に残します。ほかの方法で取り込んだ鍵は `key` が空になり、`secrets:sync` は `skip` と出して入れません。`xrpeco-infra` を一度も流していない本番には `CF_REALTIME_*` が無く、`/call` の TURN 中継は使えません。最初の `infra:deploy` で新しい鍵が作られ、`key` も残ります。

`skip CF_REALTIME_TURN_API_TOKEN` と出たときは、鍵を作り直します。

1. `vp exec alchemy state delete xrpeco-infra/prod/TurnKey` (消えるのは状態の行だけで、Cloudflare の鍵は残る)。
2. `vp run infra:deploy` で新しい鍵を作る。
3. `vp run secrets:sync --rotate CF_REALTIME_TURN_KEY_ID --rotate CF_REALTIME_TURN_API_TOKEN`。
4. `/call` で TURN が通ることを確かめてから、古い鍵を Cloudflare のダッシュボード (Realtime → TURN) で消す。

### 手元で本番の build を動かす

`vp preview` は、build した Worker を手元で動かします。先に `BETTER_AUTH_SECRET` を用意し、ローカルの D1 をマイグレーションしておきます (`vp run db:migrate`)。

`vp preview` はプロセスの環境変数を Worker に渡さず、ルートの `.env` だけを読みます。確かめたい秘密 (`MATCH_SECRET` など) は `.env` に書き、確認のあとで消します。`MATCH_SECRET` は 32 文字以上でないと未設定として扱われ、`/api/match` は `configured: false` を返します。

## 設定

宣言は `env.ts` にあります。ローカルの値は根の `.env` (git 管理外)、本番の値は `void secret put` で入れます。`.env` はデプロイされません。

| 名前                                         | 既定                                                                       | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ECO_CHALLENGE_SECRET`                       | なし (必須)                                                                | チャレンジの HMAC 鍵。手元は `vp run env:init` が作り、本番は `secrets:sync` が入れます (本番にはすでにあり、上書きしません)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `XRPL_NETWORK`                               | `xrpl:testnet`                                                             | `xrpl:testnet` か `xrpl:mainnet`。testnet では faucet、「デモで解放」、`/call` の TURN 中継の x402 が出ます。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AUTH_ORIGINS`                               | なし                                                                       | パスキーを通すオリジン (カンマ区切り)。先頭は `https://xrp.eco`。先頭のホストが検証用口座の `Domain`、検証用口座の DID の `URI` (`<origin>/did/<アドレス>`)、固定できなかった判子の URL になる (「ホスト名」)。載っているどのホストの URL の判子も読む。                                                                                                                                                                                                                                                                                                                                                       |
| `FAUCET_IP_DRIPS`                            | なし                                                                       | 1 IP 1 日の faucet の上限 (既定 20、1〜200)。会場の共有 Wi-Fi で一斉に試すときだけ上げます。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `XRPL_FAUCET_SEED`                           | なし                                                                       | testnet の faucet の口座。手元では `vp run env:init` がチェックアウトごとに 1 つ作ります。本番の分は `vpx tools/faucet-account.ts` で作ります。口座は、最初の配布の依頼が来たときに公開の testnet faucet から自分で入金を受けます。無いと faucet は配りません。                                                                                                                                                                                                                                                                                                                                                |
| `XRPL_VERIFIER_SEED`                         | なし                                                                       | xrpeco の検証用口座。千羽鶴の `ECO_SENBAZURU` と備え募金の解放の `ECO_KAIHO` を出し、xrp-ledger.toml に載る口座です。毎時の cron がこの口座の DID を合わせます。DID 文書の VC の鍵もこの秘密から導きます (下の「資格の発行者の DID」)。faucet の鍵とは分けてあります (faucet は匿名の依頼でお金を動かすため)。手元では `vp run env:init` が faucet とは別の口座を 1 つ作ります。`vpx tools/faucet-account.ts XRPL_VERIFIER_SEED` で作り、`void secret put XRPL_VERIFIER_SEED` で入れます。testnet では、口座が無ければ `crons/_verifier.ts` が公開の faucet から開きます。無いと千羽鶴も解放の資格も出ません。 |
| `X402_PAY_TO`                                | faucet の口座                                                              | `/call` の映像中継への x402 の支援が届く口座。testnet だけです。無いときは faucet の口座に届きます。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `RELIEF_DEMO_SEED`                           | なし                                                                       | testnet の `/relief` で、サーバーが署名に使う口座 (寄付者 3、模擬自治体、返還係、代理人、世帯 5) を導く鍵。無いと `/relief` は台帳を読むだけになり、返還の cron も何も送りません。作り方と入れ替え方は [demo/data.md](demo/data.md#救援デモの口座-relief_demo_seed) にあります。                                                                                                                                                                                                                                                                                                                               |
| `RLUSD_FAUCET_SEED`                          | なし                                                                       | testnet の RLUSD を持つ口座の鍵。`vpx tools/demo/relief-accounts.ts --fund` が、ここから救援の寄付者 3 口座を 30 RLUSD まで満たします。手元のツールだけが読み、Worker の秘密には入れません。無いときは tryrlusd.com で寄付者ごとに受け取ります。                                                                                                                                                                                                                                                                                                                                                               |
| `AUDIT_SEED`                                 | なし                                                                       | `tools/audit.ts` が署名に使う XRPL の鍵。手元のツールだけが読み、Worker の秘密には入れません。無いときは使い捨ての鍵を作り、その口座の住所を署名ファイルに書きます。                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `MATCH_SECRET`                               | なし                                                                       | マッチング寄付の各口の答え (fulfillment) を導く HMAC 鍵。手元は `vp run env:init`、本番は `secrets:sync` が入れます (本番にはすでにあり、上書きしません)。入れ替えると、すでに預けられた口は開けられなくなり、期限後にスポンサーへ戻ります。                                                                                                                                                                                                                                                                                                                                                                   |
| `AGENT_MODEL`                                | `@cf/mistralai/mistral-small-3.1-24b-instruct`                             | `/agent` の Workers AI のモデル (OpenRouter を使わないとき)。function calling ができるものに限ります。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `AI_GATEWAY_ID`                              | `ai`                                                                       | `/agent` が通す AI Gateway の id。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AI_PROVIDER`                                | `openrouter`                                                               | `openrouter` か `workers-ai`。`openrouter` でも、AI の binding が無ければ Workers AI です。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `OPENROUTER_MODEL`                           | `nvidia/nemotron-3.5-super-vl:free,nvidia/nemotron-3-ultra-550b-a55b:free` | OpenRouter で使うモデルを、試す順にカンマで区切って並べます。前のモデルが混んでいるか落ちているときは、OpenRouter が次のモデルに回します。知らない id が 1 つでもあると、要求全体が失敗します。`openrouter/free` は入れません。一覧の中に入れると OpenRouter はそれを先に使い、その無作為の選択には、道具を呼ばないモデルや推論を止められないモデルも含まれるためです。OpenRouter の鍵は AI Gateway (`AI_GATEWAY_ID`、本番は `ai`) が持ち (BYOK)、Worker は AI の binding から gateway を呼ぶので、Worker に鍵は要りません。                                                                                   |
| `CF_ACCOUNT_ID`                              | なし                                                                       | `/call` の中継の通信量を読むためのアカウント id (`src/call/turnUsageStore.ts`)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `CF_REALTIME_TURN_KEY_ID`                    | なし                                                                       | `/call` の TURN 中継 (Cloudflare Realtime) の鍵の id。下と両方無いと、P2P と STUN だけです。本番は `xrpeco-infra` が作り、`secrets:sync` が入れます。                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `CF_REALTIME_TURN_API_TOKEN`                 | なし                                                                       | 同じく API トークン (TURN 鍵の `key`)。Cloudflare は作ったときにしか返しません (上の「TURN の鍵」)。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `CF_ANALYTICS_API_TOKEN`                     | なし                                                                       | `/call` の中継の通信量を読むための API トークン (要る権限は Account Analytics の Read だけ)。`CF_ACCOUNT_ID` と両方あると、毎時 0 分に今月の TURN の通信量を読み、800 GB (無料枠は 1,000 GB) に達したら中継の接続情報を出すのをやめます (`src/call/turnUsage.ts`)。無ければ読まず、止めもしません。本番には `CF_ACCOUNT_ID` と一緒に入れてあります。本番の値は、鍵を増やさないためにデプロイ用のトークンと同じにしてあります (漏れたときの範囲は [security.md](security.md))。読み取りだけのトークンに替えるなら、Cloudflare で作って `vp exec void secret put CF_ANALYTICS_API_TOKEN` で入れ直します。        |
| `TURNSTILE_SITE_KEY`、`TURNSTILE_SECRET_KEY` | なし (開発は Cloudflare のテスト鍵)                                        | サインアップと faucet の Turnstile (`src/lib/turnstile.ts`)。production build に既定は無く、無いとサインアップと faucet は 503 を返します。本番の widget は `xrpeco-infra` が作り、`secrets:sync` が入れます。                                                                                                                                                                                                                                                                                                                                                                                                 |
| `TURNSTILE_E2E_TOKEN`                        | なし                                                                       | production build で、`x-e2e-token` がこの値と一致するリクエストにだけ Turnstile のテスト鍵を渡します。本番に対する撮影 (`tools/demo/record.ts`) が challenge で止まらないためです。未設定か 32 文字未満なら迂回は無効です。本番は `xrpeco-infra` が作り、`secrets:sync` が入れます。撮影のときは `vp exec alchemy state read xrpeco-infra/prod/output --reveal` の `secrets.TURNSTILE_E2E_TOKEN` を環境変数に渡します (画面やログに出さない)。                                                                                                                                                                 |
| `PINATA_JWT`                                 | なし                                                                       | IPFS に固定するための Pinata の鍵。使うのは `/api/ipfs`、判子 (`POST /api/hanko-nft`)、使い道の報告、箱の説明。無いと固定せず、`/api/ipfs` はオリジンと R2 だけに置き、判子は URL の `URI` になり、報告の `cid` は空のまま。                                                                                                                                                                                                                                                                                                                                                                                   |
| `PINATA_GATEWAY`                             | `https://gateway.pinata.cloud/ipfs`                                        | IPFS の閲覧用ゲートウェイ。判子帳はブラウザからここを読むので、別のホストにするときは CSP の `connect-src` (`middleware/00.secure-headers.ts` の `IPFS_GATEWAY`) にも足す。足さないと `ipfs://` の判子がすべて読み込めない判子になる。                                                                                                                                                                                                                                                                                                                                                                         |
| `EMAIL_FROM`                                 | なし                                                                       | サインアップの確認メールの差出人 (例 `xrpeco <noreply@mail.xrp.eco>`)。無いと確認メールを送らず、未確認のアカウントも制限しません。入れる前に下の「サインアップのメール確認」を済ませます。                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `VAPID_PUBLIC_KEY`、`VAPID_PRIVATE_KEY`      | なし                                                                       | `/news` の Web Push と毎月のリマインド。両方無いと、購読ボタンが出ず、cron も送りません。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `VAPID_SUBJECT`                              | `mailto:admin@xrp.eco`                                                     | Web Push の連絡先。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |

- `BETTER_AUTH_SECRET` は `env.ts` にありません (better-auth が直接読む)。値を作るのは `xrpeco-infra` の `BetterAuthSecret` (`alchemy.run.ts`) で、本番にはすでにあります。`void deploy` は、この秘密が無いとアップロードを止めるだけで、値は作りません。`secrets:sync` は本番にある名前を上書きしないので、`--rotate` を付けない限り本番の値が残ります。手元では `vp run env:init` が作ります。
- ネットワークを切り替えるには、値を入れてデプロイし直します。

  ```sh
  echo -n xrpl:mainnet | vp exec void secret put XRPL_NETWORK
  ```

- 開発で `/agent` を使うには、`void cloudflare login` か `CLOUDFLARE_API_TOKEN` が要ります。`void/ai` を初めて import したあとは、開発サーバーを再起動します。
- `X402_PAY_TO` も `XRPL_FAUCET_SEED` も無いとき、また mainnet では、`/api/call/ice` は x402 の支援を受け付けません (`x402Available` が `false`)。画面 (`/call`) はどの設定でも支援の案内を出しません。`/api/agent-feed` はいつも無料です。代理報告は KV (`void/kv`) に保存するので、KV が使えないと代理報告は保存できません。
- TURN 中継が使えないとき（鍵が無い、または今月の上限に達したとき）も、`/api/call/ice` は x402 の支援を受け付けません (`x402Available` が `false`)。

### VAPID 鍵を作る

```sh
node -e "const {webcrypto:c}=require('crypto');c.subtle.generateKey({name:'ECDSA',namedCurve:'P-256'},true,['sign']).then(async k=>{const j=await c.subtle.exportKey('jwk',k.privateKey);const b=s=>Buffer.from(s,'base64url');console.log('VAPID_PUBLIC_KEY='+Buffer.concat([Buffer.from([4]),b(j.x),b(j.y)]).toString('base64url'));console.log('VAPID_PRIVATE_KEY='+j.d)})"
```

公開鍵は非圧縮 65 バイトの base64url、秘密鍵は `d` の base64url です。鍵を変えると、既存の購読はすべて無効になります。

### サインアップのメール確認 (既定は無効)

`EMAIL_FROM` を入れると、パスキーでのサインアップの直後に確認リンクを送ります (`src/user/emailVerification.ts`)。

- リンクは 1 時間有効で、アドレスを確認済みにするだけです。ログインには使えません (ログインの手段はパスキーだけのまま)。
- `/verify-email` から送り直せます。送れるのはログイン中の本人だけで、同じアドレスへは 1 分に 1 通です (D1 の `verification` 表に記録)。
- 本文は日本語・英語・中国語・韓国語・ベトナム語。画面で選んでいる言語で送り、それ以外は日本語です。本文に名前は入れません (他人のアドレスを入力されたとき、その人の文章を運ばないため)。
- 未確認のアカウントは、IPFS への固定 (`POST /api/ipfs`、Pinata の有料枠を使う) が 403 (`EMAIL_NOT_VERIFIED`) になります。判子の固定 (`POST /api/hanko-nft`) はログインを求めないので影響しません。募金箱の作成、写真、報告なども変わりません。
- 手元とテストに鍵は要りません。`void dev` は送ったメールを Void の受信箱 (`/__void/inbox`、起動時にトークン付きの URL が出ます) に溜め、リンクを端末にも出します。手元で試すには `.env` に `EMAIL_FROM` を入れます。テストは `void/email/testing` の `createEmailTestHarness` で受け取ります。

既定で無効なのは、無料の範囲では知らない人に送れないためです。Cloudflare Email Sending は Workers Free では、アカウントで確認済みの宛先 (verified destination addresses) にしか送れません。任意の宛先には Workers Paid が要り、月 3,000 通までは含まれ、超えると 1,000 通ごとに $0.35 です ([料金](https://developers.cloudflare.com/email-service/platform/pricing/)、[changelog](https://developers.cloudflare.com/changelog/post/2026-11-24-email-sending-workers-free/)、[Void の説明](https://void.cloud/guide/email/domains#your-own-cloudflare-account))。

本番で有効にする手順:

1. アカウントを Workers Paid にします。
2. 送信用のサブドメインを決めます (例 `mail.xrp.eco`)。そのゾーン (`xrp.eco`) がこの Cloudflare アカウントにあることが前提です。サブドメインにすれば、`xrp.eco` 自体のメールの設定は触りません。
3. `void.config.ts` に `email: { from: 'xrpeco <noreply@mail.xrp.eco>' }` を足して `vp run deploy` します。Void が送信ドメインのオンボーディングと `SEND_EMAIL` バインディングを提示するので承認します。API トークンで動かすときは、デプロイの権限に加えて `Zone Read` と `Email Sending Edit` が要ります。
4. DNS: ゾーンが Cloudflare DNS なら、オンボーディングが DKIM・SPF・return-path (バウンス) のレコードを入れます。DMARC (`_dmarc.mail.xrp.eco` の TXT、例 `v=DMARC1; p=quarantine`) は自分で足します ([メール認証](https://developers.cloudflare.com/email-service/concepts/email-authentication/))。既存の DMARC やバウンス用のレコードとぶつかるとオンボーディングが止まるので、出てきたチェックリストに従います。`vp exec void email status --platform cloudflare` で状態を確かめ、`void.lock.json` をコミットします。
5. `echo -n 'xrpeco <noreply@mail.xrp.eco>' | vp exec void secret put EMAIL_FROM` を入れて、もう一度デプロイします。
6. 新しいアカウントを 1 つ作り、確認メールが届くこと、受け取ったメールのヘッダーで SPF・DKIM・DMARC が `pass` であることを見ます。

alchemy は使いません。`@alchemy.run/cloudflare` (beta.88) にも送信サブドメイン (`Cloudflare.Email.SendingSubdomain`) と `send_email` バインディングがありますが、Worker を作るのは Void で、`email.from` があれば Void がドメインとバインディングを用意します。同じ資源の持ち主を 2 つにしないためです。

## 定期実行 (`crons/*.ts`)

Void がデプロイのときに登録します。トリガーは 3 つです。5 分の格子に乗る仕事は `crons/periodic.ts` が 1 本で受け、分を見て選びます (中身は `_` で始まるファイルで、Void は登録しません)。1 つが失敗しても他は動き、失敗はログに出て、その回は失敗として報告されます。

| トリガー            | 仕事 (ファイル)                 | 間隔           | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                | 失敗したとき                                                                                                                                                 |
| ------------------- | ------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `crons/relief.ts`   | 同じ                            | 毎分           | 期限から 1 分（`KEEPER_GRACE_SECONDS` = 60）過ぎた `/relief` のエスクローを `EscrowCancel` でドナーへ返します (testnet だけ)。その前に、利用者が自分のウォレットで返せます。毎回、寄付者の口座の開いているエスクロー (`account_objects`、3 回の読み取り) を台帳に聞き、猶予を過ぎたものがあるときだけ履歴を読んで返します。                                                                                                                                         | 次の回に返ります。画面の「ウォレットで返還する」か「期限切れを一括返還」でも返せます。                                                                       |
| `crons/ledger.ts`   | 同じ                            | 2 分ごと       | 募金箱の口座の取引を読み、索引 (`ledger_flow`、`rlusd_flow`、`campaign_ledger`) を更新します。変化が無ければ `account_info` だけで、1 時間変化の無い箱は 10 分ごとにしか読みません (`readDue`)。アプリから送った直後は `/api/ledger-touch` がその箱を次の回で読ませます。                                                                                                                                                                                           | 集計が 1 回分遅れるだけです。アプリの外から静かな箱へ送った寄付は、最大 10 分遅れて合計に出ます。                                                            |
| `crons/periodic.ts` | `crons/_news.ts`                | 5 分ごと       | 気象庁のフィードを取り込み、緊急の項目を Web Push で送ります。                                                                                                                                                                                                                                                                                                                                                                                                      | 一覧は前回のままです。Push は再送しません。                                                                                                                  |
| `crons/periodic.ts` | `crons/_reports.ts`             | 毎時 30 分     | IPFS への固定に失敗した使い道の報告 (`campaign_update.cid` が空で、署名が残っているもの) を、古い順に 1 回 5 件まで D1 の署名から固定し直します。`PINATA_JWT` が無ければ固定できず、`cid` は空のままです。                                                                                                                                                                                                                                                          | 次の時間にもう一度試します。                                                                                                                                 |
| `crons/periodic.ts` | `crons/_quake.ts`               | 10 分ごと      | 未解放で、主催者が締めていない備え募金について、その都道府県で震度 6 弱以上があれば答えを公開します。そのあと、`ECO_KAIHO` の無い解放済みの箱へ、検証用口座から 1 回 8 箱まで出します (`XRPL_VERIFIER_SEED` が無ければ出しません)。                                                                                                                                                                                                                                 | 少しでも疑わしければ (API の停止、想定外の JSON)、何もせず次の回を待ちます。公開は取り消せないためです。資格が送れなくても解放は残り、次の回に出し直します。 |
| `crons/periodic.ts` | `crons/_health.ts`              | 10 分ごと      | `/api/health` と同じ検査をし、KV の `health:history` に 144 件 (24 時間) 残します。                                                                                                                                                                                                                                                                                                                                                                                 | 2 回の実行が重なると 1 件落ちることがあります。稼働率への影響はありません。                                                                                  |
| `crons/periodic.ts` | `crons/_verifier.ts`            | 毎時 5 分      | 検証用口座が発行し 1 時間以上未受領のまま残った Credential (受け入れ失敗の `ECO_SENBAZURU` など。`ECO_KAIHO` は除く) を最大 8 件 `CredentialDelete` して所有者準備金の上限を守り、検証者の `Domain` を `AUTH_ORIGINS` の先頭のホストに、DID の `URI` を `<先頭の origin>/did/<検証用口座>` に合わせます。testnet で口座が未開設なら公開 faucet から開きます。`XRPL_VERIFIER_SEED` が無ければ何もしません。同じ口座で署名する `_quake.ts` と重ならない分に走ります。 | 次の時間に掃除・同期し直します (同じ操作を繰り返しても結果は同じです)。                                                                                      |
| `crons/periodic.ts` | `crons/_turn.ts`                | 毎時 0 分      | Cloudflare Analytics で当月の TURN 中継量を読み、KV に残します。800 GB の上限と 80% の警告はこの値で判断します。`CF_ACCOUNT_ID` か `CF_ANALYTICS_API_TOKEN` が無ければ何もしません。                                                                                                                                                                                                                                                                                | 次の時間まで読み値は前回のままです。                                                                                                                         |
| `crons/periodic.ts` | `crons/_reminder.ts`            | 毎日 00:00 UTC | 今日が選んだ日の購読者へ、毎月のリマインドを Web Push で送ります。                                                                                                                                                                                                                                                                                                                                                                                                  | 次の日までありません。送るのは「開く」通知だけで、署名は本人がします。                                                                                       |
| `crons/periodic.ts` | `crons/_residence.ts`           | 毎日 01:00 UTC | 署名証明書が失効した住民票の資格を取り消します (testnet だけ、`RELIEF_DEMO_SEED` が要ります)。                                                                                                                                                                                                                                                                                                                                                                      | 次の日まで取り消しが遅れます。                                                                                                                               |
| `crons/periodic.ts` | `src/user/verificationPurge.ts` | 毎日 02:00 UTC | 期限の過ぎた Better Auth の `verification` 行 (始めて放置されたパスキーの手続きなど)、期限切れの `session`、未完了のまま期限を過ぎた `relief_cosign`、1 日を超えて残った `relief_reservation` を D1 から消します。同じ時刻に `payment_invoice` の期限切れも消します (`src/call/paymentStore.ts`)。                                                                                                                                                                  | 次の日まで行が残るだけです。                                                                                                                                 |

### ローカルで cron を動かす

`vp dev` が起動時に出すトークンを使います。`cron` には、動かしたいファイルの式を入れます。

```sh
curl -X POST http://localhost:5173/__void/scheduled \
  -H "Content-Type: application/json" \
  -H "x-void-dev-trigger: $(cat .void/dev-trigger-token)" \
  -d '{"cron":"*/2 * * * *","scheduledTime":'"$(date +%s000)"'}'
```

### 防災速報 (`crons/_news.ts`) の費用と異常時の動き

費用 (実測):

- cron は 1 日 288 回 (5 分ごと)、1 回あたり外向きの fetch 4 本と `news_feed` の読み取り 4 行です。
- D1 への書き込みはフィードが変わった回だけです。`news_feed` は平時で 1 日約 190 回、荒天や大地震の日は最大約 1,500 回です (無料枠は 1 日 10 万行)。`news` は変わった数行だけ書きます。
- KV は使いません。KV の無料枠 (1 日 1,000 回の書き込み) を荒天の日に超えるためです。
- Push は緊急の項目 1 件につき購読者数ぶんの fetch です。

| 起きること                      | 結果                                                                                                |
| ------------------------------- | --------------------------------------------------------------------------------------------------- |
| 気象庁が落ちる・遅い            | その回は何もしません。一覧は前回までのままです。                                                    |
| 気象庁の文面・形式が変わる      | 判定が外れるか 0 件になります。fixture のテストと、`/news` に古い日付しか並ばないことで気付きます。 |
| D1 に書けない                   | その回は失敗として報告に出ます。次の回に同じフィードを取り直します。                                |
| live の Durable Object が再起動 | タブの自動更新が止まり、再接続で戻ります。                                                          |
| VAPID 鍵が未設定                | 取り込みは続き、Push は送らず、購読のボタンも出ません。                                             |
| プッシュサービスが 400/404/410  | その購読を消します。401 は、同じ回に届いた購読があるときだけ消します。                              |
| プッシュサービスが 429/5xx      | その回は送りません (再送しません)。何分も遅れた緊急速報は役に立たないためです。                     |

## 監視

- `/api/health` は、D1 (`select 1`)、KV、R2 (`head`) をそれぞれ 3 秒で、台帳を 13 秒で調べます。
  - `down` (503): 台帳が読めないか、1 分以上進んでいません。お金が動かない状態です。
  - `degraded` (200): D1・KV・R2 のどれかが失敗したか、faucet の残高が足りないか、今月の TURN の通信量が上限の 8 割 (640 GB) を超えたか (`turn_budget_high`)、台帳の決まりの変化 (`reserve_changed`・`amendment_missing:*`・`validators_set_aside`・`offline_fee_near`、[tx/pseudo.md](tx/pseudo.md)) が見つかりました。チャットの OpenRouter のモデル (`OPENROUTER_MODEL`) のどれかを OpenRouter がもう出していないか (`ai_model_missing`。知らない id が 1 つでもあると要求全体が失敗し、チャットは調べた結果だけで答えます)、無料でなくなった (`ai_model_not_free`。gateway の OpenRouter の鍵に課金されます) ときもここです。どのモデルかは応答の `models` にあります。お金は動きます。
  - `offline_fee_near`: 台帳の基準手数料が、圏外の取引に署名する `Fee` (`OFFLINE_FEE`、100 drops) の半分 (50 drops) 以上になりました。払う画面はこのとき自動で混雑用の 1,000 drops を既定にするので、することは周知だけです。電波のあるうちに支払いの QR を作り直すよう伝えます (署名済みの 100 drops の QR は台帳に入れないことがあります)。基準手数料がさらに上がり 1,000 drops に近づくなら、`OFFLINE_FEE_CONGESTED` と受け手の上限 `OFFLINE_FEE_MAX_DROPS` (`src/xrpl/offline.ts`) を上げます。
- `/status` は、最新の状態、24 時間の稼働率、履歴の帯を出します。データは `crons/_health.ts` が貯めたものです。
- ログは Workers Logs です (`void.config.ts` の `observability`)。全リクエストを記録し、invocation log も付けます。Free は 1 日 20 万件・3 日保存、Paid は 7 日保存です。量が増えたら `head_sampling_rate` を下げます。`void project logs` はライブ tail だけです。
- 各応答には `x-request-id` が付きます。値は `cf-ray` か、無ければ UUID です。
- 外形監視 (`/api/health` を外から叩くもの) は、まだ設定していません。設定するのは所有者です。

## 手順書

### D1 を戻す

D1 には、募金箱の登録、安否、投稿、faucet の記録、台帳の索引があります。寄付、Escrow、商品券は台帳にあるので、戻らないし、戻す必要もありません。Time Travel は常に有効です (Free は 7 日、Paid は 30 日)。

```sh
# デプロイが出力した復元点か、時刻 (UTC) を指定する。戻した後の書き込みは消える
vp exec void db restore --timestamp <YYYY-MM-DDTHH:MM:SSZ> --platform cloudflare
# wrangler で bookmark を確かめてから戻すこともできる
bunx wrangler d1 time-travel info void-db --timestamp=<YYYY-MM-DDTHH:MM:SSZ>
bunx wrangler d1 time-travel restore void-db --timestamp=<YYYY-MM-DDTHH:MM:SSZ>
```

戻す前の bookmark が出力されるので、控えておきます。取り消すときに使います。マイグレーションの失敗で戻したときは、そのマイグレーションを直してからデプロイし直します。

### 救援の職員を決める

役割は `user`・`staff`・`admin` の 3 つです。できることは [accounts.md](accounts.md) の表にあります。

- `staff` の付け外しは、`admin` が `/admin` で行います (`routes/api/staff-roles.ts`)。本人が `/account` で見た「アカウント ID」で探して「職員にする」を押します。サインアップは宛先の持ち主かどうかを確かめないので、メールアドレスで探すときは「メール未確認」の印が無いことを確かめます。確認メールを入れている環境 (`EMAIL_FROM`) では、メールを確認していない職員と管理者は断られます (`src/lib/staff.ts`)。
- 付け外しのたびに、誰が・誰の・前の役割・後の役割・時刻を `role_change` 表に 1 行書きます。役割の書き換えと同じ D1 の batch で書くので、記録の無い付け替えは画面からは起きません。`/admin` に新しい順に 50 件出ます。行は消さず、アカウントを消しても ID だけが残ります。
- 自分の役割と、ほかの `admin` の役割は `/admin` では変えられません。`admin` を付けるのと外すのは、D1 で直接行います。この経路は記録が残らないので、`admin` の付け外しだけに使います。

```sh
bunx wrangler d1 execute void-db --remote --command "UPDATE user SET role = 'admin' WHERE id = '<account の id>'"
```

付け替えはセッションのキャッシュ (5 分) が切れるまで反映されません。すぐ反映するには `/api/auth/get-session?disableCookieCache=true` で読み直すか、入り直します。

### 資格の発行者の DID

- 検証用口座の DID は、毎時の `crons/_verifier.ts` が `AUTH_ORIGINS` の先頭の origin に合わせます。手で送ることはありません。
- 模擬自治体と住民名簿の DID は `vpx tools/demo/issuer-did.ts [--origin https://xrp.eco] [--apply]` で送ります (testnet だけ、`RELIEF_DEMO_SEED` が要ります)。`--apply` が無ければ simulate だけで、何も送りません。模擬自治体は 2-of-3 なので、1 人の署名が断られることを確かめてから 2 人で送ります。`AUTH_ORIGINS` の先頭が変わったら送り直します。
- DID 文書の VC の鍵は、発行者ごとに台帳の鍵と同じ秘密 (検証用口座は `XRPL_VERIFIER_SEED`、模擬自治体と住民名簿は `RELIEF_DEMO_SEED`) から別の鍵として導きます (`src/xrpl/issuerDid.ts`)。秘密を持つ人は両方の鍵を持つので、本番の発行者は VC の鍵に別の秘密を持たせてから使います。秘密を入れ替えると VC の鍵と `/.well-known/did-configuration.json` の署名も変わります。

### 秘密を入れ替える

`ECO_CHALLENGE_SECRET`・`MATCH_SECRET`・`BETTER_AUTH_SECRET`・`TURNSTILE_E2E_TOKEN` の値は `xrpeco-infra` の状態にあり、資源を作り直したときだけ変わります。状態の行だけを消して作り直させ、名前を指定して入れます。`secrets:sync` は `--rotate` で指定した名前しか上書きしません。`TURNSTILE_E2E_TOKEN` の資源名は `TurnstileE2eToken` です。

```sh
vp exec alchemy state delete xrpeco-infra/prod/EcoChallengeSecret   # 状態の行だけ。Random にクラウド側の資源は無い
vp run infra:deploy
vp run secrets:sync --rotate ECO_CHALLENGE_SECRET
```

- 入れ替えた瞬間に、発行済みのチャレンジ (募金箱を作る途中のもの) が無効になります。作り直せば通ります。
- `XRPL_FAUCET_SEED` は、`vpx tools/faucet-account.ts` で新しい口座を作ってから入れ替えます。古い口座の残高は台帳で移します。
- `XRPL_VERIFIER_SEED` を入れ替えると、xrp-ledger.toml の口座も変わります。新しい口座は次の cron で `Domain` を合わせます。古い口座が出した資格のうち未受領のものがあれば、古い鍵で `CredentialDelete` します。
- `RELIEF_DEMO_SEED` の入れ替えは [demo/data.md](demo/data.md#シードを入れ替える) にあります。
- VAPID 鍵を入れ替えると、古い購読には届きません。端末は次に通知の設定を保存したときに新しい鍵で購読し直します。サーバーは、ほかの購読に届いた回で 401 か 403 が返った古い行を消します。

### RPC を切り替える

1. ノードの一覧を直します。
   - ブラウザ: `src/xrpl/network.ts` の `FULL_HISTORY_WS`・`PRIMARY_NODE`・`BACKUP_NODE`。CSP の `connect-src` も同じ一覧から作られます。
   - Worker: `src/xrpl/serverClient.ts` の `HISTORY_RPC` と `BACKUP_RPC`。
2. デプロイします。
3. `/api/health` の `ledger` が進んでいることを確かめます。

### 機能を止める

| 止めたいもの       | 方法                                                                                                                              |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------- |
| 直前の版に戻す     | `void project rollback`                                                                                                           |
| faucet             | `void secret delete XRPL_FAUCET_SEED` (未設定なら配りません)                                                                      |
| 千羽鶴と解放の資格 | `void secret delete XRPL_VERIFIER_SEED` (未設定なら資格を出さず、xrp-ledger.toml に口座を載せません)                              |
| 救援デモ           | `void secret delete RELIEF_DEMO_SEED` (未設定なら `/relief` は台帳を読むだけで、cron も何も送りません)                            |
| 通知               | `VAPID_PRIVATE_KEY` を消す (購読ボタンが消え、cron は何も送りません)                                                              |
| 備え募金の自動解放 | `crons/periodic.ts` の `JOBS` から `quake` を消してデプロイする。預かったお金は、1 年後に寄付者が `EscrowCancel` で取り戻せます。 |
| 1 つの API         | その handler の先頭で `return c.json({ error: 'disabled' }, 503)` を返してデプロイする                                            |

### 障害を調べる

1. `/status` で、いつから `down` か `degraded` かを見ます。`/api/health` で今の状態を見ます。
2. Cloudflare ダッシュボードの Workers → Observability で、エラーのログか request id (`cf-ray` と同じ値) を探します。
3. 台帳が `down` なら、XRPL 自体の問題かを確かめます (https://livenet.xrpl.org、https://testnet.xrpl.org)。そうでなければ、上の手順で RPC を切り替えます。
