# デモのデータと口座

デモで使うデータ、口座、それを用意する操作をここにまとめます。どれも testnet 専用で、本番 (mainnet) の運用には 1 つも要りません。コードの場所と、本番へ移すときに外すものは [README.md](README.md) にあります。

| 用意するもの                 | 置き場所                       | 作り方                                                |
| ---------------------------- | ------------------------------ | ----------------------------------------------------- |
| ローカルのサンプルデータ     | ローカルの D1 と testnet       | `vp run demo:seed`、`vp run demo:seed:ledger`         |
| 公開中のアプリに置くデモの行 | 公開中のアプリの D1 と testnet | `POST /api/relief-demo` の `prod-seed`                |
| 救援デモの口座               | testnet                        | `RELIEF_DEMO_SEED` と `tools/demo/relief-accounts.ts` |

## ローカルのサンプルデータ

ローカル開発とデモ用です。testnet 専用で、本番では使いません。

| コマンド                  | 内容                                                                                                                                                                                                                                                                     |
| ------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `vp run demo:seed`        | ローカルの D1 を必ず消して作り直し、サンプルを入れます (`vp run dev:setup` もこれを呼びます)。掲示板と防災マップ用に、5 ゾーンの【デモ】投稿 54 件 (位置情報付き、署名済み) も drizzle-seed で作ります。`/relief` はこれらを数えません (受給資格のない口座のため 0 件)。 |
| `vp run demo:seed:ledger` | サンプルのウォレットに testnet の faucet で入金し、寄付・支払い・Escrow を実際に送ります。                                                                                                                                                                               |

本番では動きません。理由は 3 つです。

- `void db seed` が触るのは、ローカルの D1 (`.void/v3`) だけです。
- 2 つのコマンドは、最初に `assertTestnet()` (`db/demo/wallets.ts`) を呼びます。`XRPL_NETWORK` が testnet でなければ止まります。
- `demo:seed:ledger` は、常に testnet の RPC と faucet を使います。

### ログイン用のアカウント (開発専用)

パスワードは開発用で、公開されている前提の値です (`db/demo/data.ts`)。本番の D1 には作りません。

| メール               | パスワード           | 名前                 | 役割                                                |
| -------------------- | -------------------- | -------------------- | --------------------------------------------------- |
| `organizer@xrp.eco`  | `eco-organizer-dev`  | 天草たすけあいネット | 主催者 (熊本・静岡・宮城・北海道・兵庫の募金箱)     |
| `organizer2@xrp.eco` | `eco-organizer2-dev` | ゆきぐに灯油便       | 主催者 (新潟・石川・東京・高知・大阪・沖縄の募金箱) |
| `admin@xrp.eco`      | `eco-admin-dev`      | xrpeco 運営          | 管理者 (`role: admin`)                              |

### ウォレット

自動の操作ではパスキーのウォレットを作れません。そのため、サンプルの鍵は `.void/seed-wallets.json` (git 管理外) に置きます。ファイルが無ければ、`demo:seed` がその場で作ります。チェックアウトごとに鍵は別になります。

| 名前                                   | 役                                                                                         |
| -------------------------------------- | ------------------------------------------------------------------------------------------ |
| 募金箱の `id` (15 箱)                  | 各募金箱の受け取り口座                                                                     |
| `haruka`                               | 上天草で被災した住民                                                                       |
| `kenji`                                | 東京の寄付者                                                                               |
| `mei`                                  | 福岡のボランティア                                                                         |
| `sato`                                 | 新潟の孤立集落の住民                                                                       |
| `yuta`、`aiko`、`daiki`、`ren`         | 熊本・新潟の住民 (安否を出し、寄付もする)                                                  |
| `payees` の 6 つ (`shop-amakusa` など) | 支払先 (弁当店、ホームセンター、燃料店など)                                                |
| `resident-1`〜`resident-80`            | 安否を出した住民 (台帳には載りません)                                                      |
| `drill-<zone>-<n>` (54 口座)           | 【デモ】投稿に署名する住民 (台帳には載りません。受給資格がないので `/relief` は数えません) |

- ファイルの `preimages` は、備え募金の答えです (`campaign.fulfillment` と同じ値)。
- 主催者として操作するには、募金箱の `id` の family seed を `/wallet` の取り込みに貼ります。
- 鍵を作り直すには、ファイルを消してから `demo:seed` と `demo:seed:ledger` を流します。

### 筋書き

元にしたのは、`src/news/__tests__/fixtures` にある気象庁のフィードの実物です。2026-11-19 に熊本県天草・芦北地方で最大震度 5 弱の地震があり、2026-11-21 に新潟県でレベル 4 の土砂災害の警報が出ました。

| データ                    | 件数                     | 内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------------- | ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 募金箱 (`campaign`)       | 15                       | RELIEF 9 (`amakusa-meals`、`ashikita-roofs`、`niigata-kerosene`、`noto-mimamori`、`tokyo-kodomo`、`noto-water`、`miyagi-shelter`、`osaka-foodbank`、`hokkaido-winter`)、SONAE 6 (`kumamoto-sonae`、`shizuoka-sonae`、`kochi-sonae`、`okinawa-typhoon`、`hyogo-sonae`、`niigata-sonae`)。RELIEF には支払先 (`campaign_payee`、6 件) が付き、使い道の報告 (`campaign_update`) は RELIEF に 10 件、`niigata-sonae` に 1 件です。SONAE はまだ解放されていません (11-18 の地震は 5 弱のため)。`niigata-sonae` だけは締め切り (11-20) が過ぎて報告もあるので、お礼の千羽鶴 (`SenbazuruBox`) と返金ボーナス (`BonusPanel`) の画面がそのまま見られます。 |
| 掲示板 (`post`)           | 26 (+ 訓練用 54 = 計 80) | 署名済み。通常 26 件に加え、掲示板と地図用の【デモ】投稿 54 件を drizzle-seed で作成。`checkPost` を通らなければ seed が止まります。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 安否 (`anpi`)             | 90                       | 10 件は手書き。80 件は drizzle-seed で作り、各住民の鍵で署名し直します。`ANPI_SEED` (2026) が同じなら、同じ結果になります。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 防災情報 (`news`)         | 7                        | fixture を `crons/_news.ts` と同じ関数で読みます。critical の行は通知済みにしてあるので、Push は送られません。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| RLUSD 索引 (`rlusd_flow`) | 合成サンプル             | `ashikita-roofs` 向けに画面表示用の合成 RLUSD 入金行 (`rlusdDemo`) を入れます。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

`demo:seed:ledger` が台帳に送るもの:

1. サンプルの 8 人 (`people`: `haruka`、`kenji`、`mei`、`sato`、`yuta`、`aiko`、`daiki`、`ren`) に faucet から入金します。募金箱には入金しません (寄付として数えられてしまうため)。
2. メッセージ付きの寄付を 24 件送ります。SONAE の 6 箱への 2 XRP は、Escrow の宛先の口座を作るためです。
3. 備え募金を 6 件預けます (`kenji` → `kumamoto-sonae` 15 XRP、`mei` → `shizuoka-sonae` 10 XRP、`ren` → `kochi-sonae` 8 XRP、`aiko` → `okinawa-typhoon` 10 XRP、`daiki` → `hyogo-sonae` 12 XRP、`sato` → `niigata-sonae` 6 XRP)。備えは実際の時刻で作られるので、`niigata-sonae` の備えは締め切り (11-20) より後になり、返金ボーナスの対象には入りません (画面を見るためのデータです)。
4. `amakusa-meals` から弁当店へ 12 XRP を払います。

弁当店の口座が既にあれば、全部済んでいるとみなして何もしません。途中で止まったときに流し直すと、寄付が二重になることがあります。台帳の索引は `crons/ledger.ts` が 2 分ごとに作ります。すぐ見たいときは、[maintenance.md](../maintenance.md) のローカルで cron を動かす手順で `*/2 * * * *` を叩きます。

## 公開中のアプリに置くデモの行 (`prod-seed`)

ローカルの seed は、公開中の testnet アプリには届きません。代わりに、サーバーが自分のデモの鍵で、デモ用の募金箱 9・店 4・【デモ】の投稿 22・安否 10 を作ります (`src/demo/prodSeed.ts`。中身は `src/demo/prodSeedData.ts`)。安否はローカルの手書き 10 件と同じです。使い道の報告は、どれも箱の鍵で署名します。支払いを説明する報告には、台帳に載ったその支払いのハッシュを付けます (`amakusa-meals` と `osaka-foodbank` の店への支払い)。`amakusa-meals` は商品券の発行口座 (`voucher-amakusa`) に 6 XRP を移し、その口座が 1 枚 1 XRP の商品券 (MPT) を 4 枚分発行します。箱のページと `/vouchers` に、箱の商品券として出ます。箱の 1 つ (`noto-water`) には RLUSD の trust line も張ります。RLUSD を持たない人が XRP で払って RLUSD を届ける寄付を、公開中のアプリで試せるようにするためです。`admin` のアカウント ([maintenance.md](../maintenance.md#救援の職員を決める)) で `/relief` を開き、DevTools のコンソールで実行します。

```js
const prodSeed = async (body) =>
  (
    await fetch('/api/relief-demo', {
      body: JSON.stringify({ action: 'prod-seed', ...body }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  ).json();

await prodSeed({ dryRun: true }); // 計画だけ (送らない)
await prodSeed({}); // 台帳に送り、行を入れる。`complete: true` が返るまで繰り返す
await prodSeed({ undo: true }); // 固定 id の箱・投稿・支払先・報告・安否を消す
```

- 鍵は `RELIEF_DEMO_SEED` から `prod-seed/<名前>` で導きます。id が固定で、行は `INSERT OR IGNORE` で入れるので、何度流しても増えません。使い道の報告だけは、署名が無いか、付ける支払いのハッシュが変わったときに書き換えます (IPFS の控えは作り直し)。
- サーバーの `XRPL_NETWORK` が testnet でない (未設定を含む) と 403 (`testnet_only`) です。同時には 1 件だけ動きます (`prod_seed_busy`)。
- `undo` のあとに残るのは、運営者のアカウント行 (`prod-seed-*@prod-seed.invalid`) と台帳の取引です。
- ログイン用のアカウント (上の 3 つ) は、公開中のアプリの D1 には作りません。

### 撮影で開いた募金箱 (商品券の場面)

`voucher` の場面 (`tools/demo/record.ts`。v2 の動画には使っていない。募金箱のページで商品券を発行する手順のままなので、発行を `/vouchers` の専用発行口座で行ういまの画面では撮れない) は、撮るたびに本番へ募金箱を 1 つ開きます。`prod-seed` の箱とは違い、鍵はその回だけの仮想パスキーにあります (`undo` でも消えません)。`record.ts` は主催者のウォレットのバックアップを `<out>/voucher-organizer.txt` に残すので、`/wallet` で取り込めば、店への精算、商品券の回収、残高を出して箱を閉じる操作ができます。

下の表の 1 つ目の箱は、この書き出しを足す前に撮ったので鍵がありません。口座に約 24 XRP が残っていて、アプリの「閉じる」は `BOX_HOLDS_XRP` で断られます。鍵が無い口座に寄付が入り続けないよう、D1 の `campaign.closedAt` を直接入れて閉じた扱いにしてあります (`vp exec void db execute --remote`。元に戻すなら `closedAt` を `NULL` にする)。`/give` の一覧には出ず、箱のページは「閉じられました」と出て寄付を受け付けません。これまでの寄付と支払いはページと台帳に残り、照合レポートも数えます。口座の test XRP と、配った商品券の残りは動かせません。

| 箱                                                                     | 台帳に残したもの                                                                                                                                                                                 |
| ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 「商店街で使える食事券（訓練）」(`rJd8WtDJ6NKoPs7d9M4RKKE2GBPuBM9ZBC`) | 商品券の発行 `65F3360D37FB…`、世帯へ 500 枚、世帯から加盟店へ 200 枚 `B43F91803DF9…`。期限は 2026-12-29。店は箱へ戻していないので未精算                                                          |
| 「商店街で使える食事券（訓練）」(`rLUkocCFiyzAtvXA4ZVFoqhYgVppKWy1qf`) | 商品券の発行 `522F66825261…`、世帯へ 500 枚、世帯から加盟店へ 200 枚 `500651BE0557…`。鍵は `tools/demo/out/film7/voucher-organizer.txt` にある (git 管理外) ので、精算と回収をして箱を閉じられる |

## デモ専用の API

`POST /api/relief-demo` (`routes/api/relief-demo.ts`) は、デモの口座とデータを整える 3 つの操作だけを受けます。どれも `admin` (`requireAdmin`) だけが呼べ (`staff` には 403 `admin_only`)、サーバーの `XRPL_NETWORK` が testnet でなければ 403 (`testnet_only`)、`RELIEF_DEMO_SEED` が無ければ 503 (`not_configured`) です。`dryRun: true` は計画だけを返し、何も送りません。

| `action`        | すること                                                                                           | 守り                                                                                                                                             |
| --------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| `refill`        | デモの世帯が受け取った RLUSD を、元の寄付者へ戻す                                                  | 開いている relief の Escrow があれば 409 (`escrows_open`)。同時に 1 件 (`refill_busy`)。宛先は計画 (`planRefill`) が決め、リクエストでは選べない |
| `open-accounts` | シードが導くデモ口座のうち、台帳に無いものを testnet の公開 faucet で開く                          | 同時に 1 件 (`accounts_busy`)。開いている口座には何も送らない。開く口座はシードが決めるので、faucet を任意の口座へ向けられない                   |
| `prod-seed`     | デモ用の募金箱・店・【デモ】の投稿・安否を作る ([上の節](#公開中のアプリに置くデモの行-prod-seed)) | 同時に 1 件 (`prod_seed_busy`)。`undo` は固定 id の行だけを消す                                                                                  |

手元にシードがあるときは、同じことを `tools/demo/relief-accounts.ts` (`--refill`、`--fund`) でもできます ([owner-steps.md](owner-steps.md))。

## 救援デモの口座 (`RELIEF_DEMO_SEED`)

`/relief` のデモでは、寄付者 3・模擬自治体 (発行者)・返還係 (`keeper`)・代理人・世帯 5 の口座を、1 つの秘密 `RELIEF_DEMO_SEED` から導きます (`src/demo/keys.ts`)。アドレスは `src/demo/scenario.ts` に貼ってあり、シードが別のアドレスを導くと、サーバーは署名を断ります。模擬住民名簿 (`jumin`、`JUMIN_ROLE`) と、発行者の署名者 3 つ (`cosign-*`) のアドレスは貼りません。

- 作る: `vpx tools/demo/relief-accounts.ts` がシードとアドレスを出します。`--fund` で資金とトラストラインを用意します。`RLUSD_FAUCET_SEED` (testnet の RLUSD を持つ口座) があれば、同じ `--fund` が寄付者 3 口座を 30 RLUSD まで満たします。無ければ tryrlusd.com で寄付者ごとに受け取ります。
- 入れる: `void secret put RELIEF_DEMO_SEED`。無いと `/relief` は台帳を読むだけになり、返還の cron も何も送りません。
- 撮影の前後の操作 (RLUSD の補充、代理人の Ticket、資格のリセット、状態の確認) は [owner-steps.md](owner-steps.md) にあります。

### シードを入れ替える

`RELIEF_DEMO_SEED` を入れ替えると、デモの口座がすべて変わります。`vpx tools/demo/relief-accounts.ts` が出すアドレスを `src/demo/scenario.ts` に貼ってからデプロイします (食い違うと、サーバーは署名を断ります)。新しい口座は `--fund` で開きます。発行者を 2-of-3 にした後で入れ替えるなら、先に `--multisig --rollback --apply` で戻します。

### 救援デモの未開設口座を用意する (1 回だけ)

本番のシードは Workers の secret にしか無いので、シードから導く口座のうち未開設のものがあればサーバーから開けます。`admin` のアカウント ([maintenance.md](../maintenance.md#救援の職員を決める)) で `/relief` を開き、DevTools のコンソールで実行します。

```js
const openAccounts = async (dryRun) =>
  (
    await fetch('/api/relief-demo', {
      body: JSON.stringify({ action: 'open-accounts', dryRun }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    })
  ).json();

await openAccounts(true); // 未開設の口座の一覧だけ (送らない)
await openAccounts(false); // 未開設の口座だけを testnet の faucet で開く。開いた口座は opened に出る
```

- サーバーの `XRPL_NETWORK` が testnet でなければ 403 (`testnet_only`) です。開いている口座は飛ばすので、2 回目は何も送らず `opened: []` を返します。新しく開いたドナー・世帯の口座には RLUSD のトラストラインも張ります。
- 手元にシードがあるときは `RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --fund` でも同じように開けます (こちらは全ドナー・世帯のトラストラインも張り直し、RLUSD の残高を表示します)。

### 発行者を 2-of-3 にする (1 回だけ)

模擬自治体 (発行者) を、`cosign-server`・`cosign-oracle`・`cosign-reviewer` の 2-of-3 の SignerList にし、マスターキーを止めます ([architecture.md](../architecture.md#発行者の-2-of-3-マルチシグ))。まず計画だけを見て、確かめてから送ります。testnet の発行者には適用済みです (SignerListSet `D4B8CF53…`、AccountSet `F3274099…`)。

```sh
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig           # 計画だけ (送らない)
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig --apply   # SignerListSet、検証後に AccountSet asfDisableMaster
```

- SignerList は発行者の所有者準備金を 1 つ (testnet で 0.2 XRP) 使います。署名者の口座に資金は要りません。
- 発行者に RegularKey があると断ります (それ 1 つで署名できてしまうため)。
- 送った後は、`/relief` の「1. 資格を発行」がすぐには台帳に載らず、「2 人目の署名待ち」に出ます。依頼した職員とは別の `staff` / `admin` のアカウントで承認します。デモの撮影には職員のアカウントが 2 つ要ります ([maintenance.md](../maintenance.md#救援の職員を決める))。
- 戻すとき: マスターキーが止まっているので、SignerList を外すこと自体が 2 人の署名の要る取引です。ツールは、まず 2 つの署名者の鍵でマスターキーを戻し (`AccountSet` の `ClearFlag` 4、マルチシグ)、次にマスターキーで SignerList を消します (`SignerListSet` の `SignerQuorum` 0)。署名者の鍵が 2 つそろわなければ戻せません。

```sh
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig --rollback           # 計画だけ
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --multisig --rollback --apply
```
