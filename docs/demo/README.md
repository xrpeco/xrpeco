# デモ

xrpeco の公開中の版は testnet のデモです。この文書は、デモのためだけにあるコード・データ・文書がどこにあるかと、本番 (mainnet) へ移すときに何を外し、何を置き換えるかをまとめます。デモの話はこのディレクトリに集め、ほかの文書には書きません。

| 読みたいこと                                  | 文書                             |
| --------------------------------------------- | -------------------------------- |
| サンプルデータ、デモの口座、デモ専用の API    | [data.md](data.md)               |
| デモ動画の台本                                | [script.md](script.md)           |
| 撮影の前に確かめること                        | [checklist.md](checklist.md)     |
| 所有者が流すコマンド (順番、目安、取り消し方) | [owner-steps.md](owner-steps.md) |
| 動画の説明文                                  | [youtube.md](youtube.md)         |

## デモだけのもの

次の場所にあるものは、デモのためだけにあります。本番では消します。

| 場所                                                                 | 中身                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/demo/scenario.ts`                                               | `/relief` の筋書き。想定の地震、5 つのゾーンの合成データ、寄付者 3 層、模擬の世帯 5、住民名簿、口座のアドレス、短い期限 (60〜180 秒)、金額の縮尺 (1/10000)                                                                                                                                                                                                                                                                                                      |
| `src/demo/keys.ts`                                                   | 1 つの秘密 (`RELIEF_DEMO_SEED`) から、デモの口座の鍵をすべて導く                                                                                                                                                                                                                                                                                                                                                                                                |
| `src/demo/ops.ts`                                                    | RLUSD を寄付者へ戻す (`refillDemo`)、足りない口座を faucet で開く (`openDemoAccounts`)                                                                                                                                                                                                                                                                                                                                                                          |
| `src/demo/refill.ts`、`reset.ts`、`reliefReadiness.ts`、`tickets.ts` | 撮り直しの準備。戻す額の計画、資格の削除、状態の点検、代理人の Ticket                                                                                                                                                                                                                                                                                                                                                                                           |
| `src/demo/slots.ts`                                                  | 撮り直しや `refillDemo` などが、同じ支払いを二度送らないように持つ予約の鍵 (`REFILL_SLOT` など)                                                                                                                                                                                                                                                                                                                                                                 |
| `src/demo/prodSeed.ts`、`prodSeedData.ts`                            | 公開中のアプリに置くデモの募金箱・店・【デモ】の投稿                                                                                                                                                                                                                                                                                                                                                                                                            |
| `src/demo/authority.ts`、`src/demo/CounterResidence.tsx`             | 模擬の本人確認・住民名簿 (`ECO_JUMIN`) と窓口の確認画面                                                                                                                                                                                                                                                                                                                                                                                                         |
| `routes/api/relief-demo.ts`                                          | 上の操作を呼ぶ API (`refill`・`open-accounts`・`prod-seed`)。`admin` だけ、testnet だけ                                                                                                                                                                                                                                                                                                                                                                         |
| `db/demo/`                                                           | ローカルのサンプルデータ (`vp run demo:seed`)。本番の D1 に要る行は 1 つもない                                                                                                                                                                                                                                                                                                                                                                                  |
| `tools/demo/`                                                        | 撮影と組み立て (`record.ts`、`assemble-v2.ts`、`wafu.ts`、`final-check.sh`)、取引の流れごとの動画 (`tx-videos.ts` と `tx-flows/`。`bun tools/demo/tx-videos.ts --url <BASE_URL>` で手元のインスタンスを撮り、各取引を台帳で確かめてエクスプローラーで見せる)、口座の用意 (`relief-accounts.ts`)、ローカルの台帳データ (`seed-ledger.ts`)、発行者の 2-of-3 の予行演習 (`multisig-rehearsal.ts`、使い捨ての口座)、再被災の上乗せの予行演習 (`repeat-disaster.ts`) |
| `docs/media/tx/`                                                     | README の「すべての取引の流れを動画で」の GIF。撮り直したら `vpx tools/demo/tx-gifs.ts` を流す (全取引を testnet で確かめ直し、1 MiB 未満の GIF と README の日英の一覧を書き直す)                                                                                                                                                                                                                                                                               |
| `docs/demo/`                                                         | この文書と、上の表の文書                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `slides/`                                                            | 発表のスライド                                                                                                                                                                                                                                                                                                                                                                                                                                                  |

依存の向きは一方通行です。`src/demo/` は製品のコードを読みますが、製品のコードが `src/demo/` を読むのは、下の「製品のコードとの接点」に挙げた場所だけです。新しい接点は lint (`vite.config.ts` の `no-restricted-imports`) が止めます。

## 製品のコードとの接点

`/relief` の仕組み (規則の計算、台帳の読み取り、Verify、2 人目の署名) は製品のコードで、`src/relief/` にあります。デモと接しているのは次の 3 種類です。

### 1. 筋書きのデータを読む場所

本番では、ここが本物の設定に変わります。災害、ゾーンの被害の入力、寄付者の口座と規則、発行者の口座です。世帯は定数ではなく、自治体の名簿との照合から来ます。

| 場所                                                         | 読むもの                                                         |
| ------------------------------------------------------------ | ---------------------------------------------------------------- |
| `src/relief/engine.ts`                                       | ゾーン、寄付者、世帯、住民名簿、災害のコード                     |
| `src/relief/ledger.ts`                                       | 寄付者・発行者・返還係・代理人の口座、世帯、ゾーン、災害のコード |
| `src/relief/verify.ts`、`src/relief/cosign.ts`               | 寄付者の規則、発行者の口座                                       |
| `src/relief/offlineClaim.ts`                                 | 災害のコード                                                     |
| `src/relief/receipts.ts`                                     | 寄付者の口座、世帯の口座                                         |
| `routes/api/relief-ledger.ts`、`routes/api/relief-cosign.ts` | 寄付者、代理人の口座、発行者の口座                               |
| `pages/relief.tsx`                                           | 画面に出すすべて (`CounterResidence` を含む)                     |
| `src/agent/context.ts`                                       | 世帯の一覧 (`MOCK_HOUSEHOLDS`)                                   |
| `routes/api/authority.ts`、`crons/_residence.ts`             | 模擬の本人確認と失効確認 (`src/demo/authority.ts`)               |
| `routes/api/issuers.ts`                                      | 発行者の口座と住民名簿の口座 (画面が資格の名前を出す相手)        |

### 2. サーバーが鍵を持って署名する場所

デモでは、寄付者・発行者・世帯・代理人の署名を、サーバーが `RELIEF_DEMO_SEED` から導いた鍵で代行します。本番では、それぞれが自分の端末か HSM で署名し、サーバーは署名しません。

| 場所                                                                                 | 何に署名するか                                                                                                             |
| ------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------- |
| `src/relief/ledger.ts` (`reliefWallet`)                                              | 資格の発行と受け入れ、Escrow の作成、受け取り、返還                                                                        |
| `src/relief/receipts.ts` (`withRole`)                                                | 給付ごとの受領証の発行 (`NFTokenMint`) と書き換え (`NFTokenModify`)。本番では各支援団体が自分の鍵で送る                    |
| `src/relief/cosign.ts`、`routes/api/relief-cosign.ts` (`reliefKeypair`、`COSIGNERS`) | 発行者の 2-of-3 の署名 1 件ずつ。デモでは 3 つの鍵をサーバーが持つ                                                         |
| `routes/api/authority.ts`、`crons/_residence.ts` (`reliefWallet`、`JUMIN_ROLE`)      | 住民の Credential (`ECO_JUMIN`) の発行と削除、署名用電子証明書が失効したときの削除。本番では自治体の住民課が自分の鍵で出す |
| `routes/api/relief-ledger.ts`、`routes/api/relief-cosign.ts`、`crons/relief.ts`      | 秘密 `RELIEF_DEMO_SEED` を読んで、上の関数へ渡す。無ければ 503 を返すか、何も送らない                                      |

期限切れの返還 (`EscrowCancel`) だけは、本番でもサーバーが送ってかまいません。誰が送ってもお金は寄付者にしか戻らず、送る鍵は手数料を払うだけだからです。

### 3. デモのための分岐

| 場所                                                                                             | 何をしているか                                                                                                                                               | 本番では                                                                                                                                             |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/relief/engine.ts` の `fullTerm` の既定値 (`false`)、`src/relief/verify.ts` の期限の照合     | 寄付者ごとの期限に、本来の 7〜30 日ではなく `demoTermSeconds` (60〜180 秒) を使う                                                                            | `fullTerm` の既定を `true` にして、`defaultTermSeconds` を使う。今も、職員が預けるときに選べば 7〜30 日で切れる (`/api/relief-ledger` の `fullTerm`) |
| `src/demo/scenario.ts` の `TESTNET_RLUSD_SCALE`                                                  | 預ける RLUSD を規則の額の 1/10000 にする (testnet の faucet が 1 回 100 RLUSD のため)                                                                        | 縮尺を外す                                                                                                                                           |
| `routes/api/relief-ledger.ts` の `wardReports`                                                   | 区ごとの住民の報告を、模擬の住民名簿 (`JUMIN_ROLE`) が出した承認済みの `ECO_JUMIN` を持つ口座の位置付き投稿に限って数える (表示と AI の被害判定のスコアだけ) | 自治体の本物の名簿の口座が出した資格を読む                                                                                                           |
| `src/relief/oracleRun.ts` (`recordAttestationOnce`)、`src/relief/verify.ts` の `ORACLE_SCENARIO` | AI の被害判定に、合成の地震記録と被害報告 (`src/demo/damageReports.ts`) と、模擬の住民名簿 (`registerAddress`) の `ECO_JUMIN` 住民報告数を渡す               | 気象庁・P2P の本物の地震記録と、自治体が集めた本物の報告・名簿を渡す                                                                                 |
| `pages/relief.tsx`                                                                               | 世帯を選ぶ欄、模擬の住民コード、合成データの注記、期限の秒数の表示                                                                                           | 画面を、職員用と住民用に分けて作り直す                                                                                                               |
| `src/agent/tools.ts`、`src/agent/context.ts`                                                     | AI の道具 `evaluate_relief_eligibility` が、模擬の世帯を引く                                                                                                 | 道具を外すか、本物の照合につなぐ                                                                                                                     |
| `pages/join.tsx`                                                                                 | デモの募金箱 (`/c/amakusa-meals`) へのリンク                                                                                                                 | 外す                                                                                                                                                 |
| `src/fate/server.ts` の `campaign.drill`、`src/campaign/ui/SonaePanel.tsx`                       | 備え募金の「デモで解放」(testnet だけ。mainnet ではサーバーが断る)                                                                                           | そのままでよい (mainnet では出ない)                                                                                                                  |
| `src/lib/turnstile.ts` の `x-e2e-token`                                                          | 撮影と自動の確認が Turnstile で止まらないよう、テスト鍵を渡す (`TURNSTILE_E2E_TOKEN` があるときだけ)                                                         | 秘密を入れない                                                                                                                                       |
| `routes/api/openapi.json.ts`                                                                     | `routes/api/relief-demo.ts` の `postBody` を読み、`/api/relief-demo` を API の文書 (`routes/llms.txt.ts` も読む) に載せる                                    | import と `/api/relief-demo` の項を外す                                                                                                              |

## 本番へ移すとき

1. `src/demo/`、`routes/api/relief-demo.ts`、`db/demo/`、`tools/demo/`、`docs/demo/` を消す。`routes/api/openapi.json.ts` の `relief-demo.ts` の import と `/api/relief-demo` の項も外す。`package.json` の `demo:seed`・`demo:seed:ledger` と、`dev:setup` の中の呼び出しも消す。
2. `vp check` が、消えた `src/demo/` を読んでいる場所をすべて挙げる。上の 1 と 2 の一覧と同じはずなので、1 つずつ本物の設定と署名に置き換える。
3. 上の 3 の表の分岐を外す。
4. 秘密 `RELIEF_DEMO_SEED` と `TURNSTILE_E2E_TOKEN` を入れない (`env.ts` と `env.example` からも外す)。千羽鶴と解放の資格は検証用口座の鍵 (`XRPL_VERIFIER_SEED`) で出すので、それは残す。
5. `XRPL_NETWORK=xrpl:mainnet` で build し、faucet と「デモで解放」が出ないことを確かめる ([testing.md](../testing.md))。
6. D1 は空から始めてよい。マイグレーションは最初から流す。初期の `20260508120500_seed_void_demo.sql` はひな形の行を入れるが、あとのマイグレーション (`20261120175158`、`20261121155222`) がその表と行を消すので、流し終えた D1 にデモの行は残らない。
7. 法令 (資金決済法、寄付金控除) と、発行者が RLUSD の Escrow を許しているかは [ROADMAP-ja.md](../../ROADMAP-ja.md) と [security.md](../security.md#残る信頼とリスク) を見る。

## 残っている作業

| やること                                                                                       | 状態                                                                                                                                                                                                    |
| ---------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| デモ動画の撮影と組み立て (`record.ts` → `assemble-v2.ts`、回の分け方は [script.md](script.md)) | 撮影と組み立ては済み。撮り直すときは `--preflight` で FAIL が無いことを確かめてから流す（`offline-claim` を撮るときだけ、期限内の `ECO_DAIRI` の helper が 3 つ未満かも確かめる。preflight は数えない） |
| 動画の公開 (アップロード、URL を `README.md` と `slides/` に書く、`tools/demo/final-check.sh`) | 所有者が行う。動画は組み立て済み。手順は所有者の手元にあり、リポジトリには置かない                                                                                                                      |
| 撮影用の staff セッション (`staff.json`)                                                       | サインインには期限がある。切れていたら入り直し、`role` を確かめる                                                                                                                                       |
| 発行者の 2-of-3 (`tools/demo/relief-accounts.ts --multisig --apply`)                           | testnet の発行者には適用済み (資格の発行に職員が 2 人要る)。外すときの手順は [data.md](data.md#発行者を-2-of-3-にする-1-回だけ)                                                                         |
