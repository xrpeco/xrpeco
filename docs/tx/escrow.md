# エスクロー

xrpeco のエスクローは、使い方で 4 種類に分かれる。どれも `Condition` (`PREIMAGE-SHA-256`) と `CancelAfter` を持ち、`FinishAfter` は付けない。種類を分けるのは、解放の答え (fulfillment) を誰が持ち、いつ渡すかで、信頼する相手がそれぞれ違う。すべての取引に共通する決まりと Memo の形は [transactions.md](../transactions.md)、取引ごとの項目は [取引ごとの意味](../transactions.md#取引ごとの意味) にある。図の読み方は [取引の流れ](../transactions.md#取引の流れ) と同じ。

## 4 種類

| 種類             | 作る人 → 宛先                  | 資産         | 条件                                  | 答えの置き場所                                                                                | `CancelAfter`                                                   | 受け取りを送る人                                           |
| ---------------- | ------------------------------ | ------------ | ------------------------------------- | --------------------------------------------------------------------------------------------- | --------------------------------------------------------------- | ---------------------------------------------------------- |
| 備え募金         | 寄付者 → 募金箱                | XRP か RLUSD | 箱ごとに 1 つ。箱への約束すべてで同じ | D1 の `campaign.fulfillment`。震度 6 弱以上の地震か訓練で解放するまで見せない                 | 作成から 365 日                                                 | 箱の主催者 (8 件ずつ Batch)。解放のあとは答えを知る誰でも  |
| 災害救援金の給付 | 支援団体 (国・県・国際) → 世帯 | RLUSD        | 給付ごとに 1 つ                       | 保存しない。サーバーの秘密 (`RELIEF_DEMO_SEED`) から給付ごとに導く                            | デモは 180・120・60 秒、本番の長さ (`fullTerm`) は 30・14・7 日 | 世帯、`ECO_DAIRI` を持つ代理人、圏外の代理人の署名を運ぶ人 |
| マッチング寄付   | スポンサー → 募金箱            | XRP          | 口ごとに 1 つ                         | 保存しない。`MATCH_SECRET` の HMAC から口ごとに導き、台帳で確かめた寄付 1 口分に 1 つだけ渡す | 箱の締め切り、または作成から指定の日数 (画面の既定 30 日)       | その口を満たした寄付者                                     |
| 紙の商品券       | 送る人 → 加盟店                | XRP          | 券ごとに 1 つ                         | 送る人の端末 (`eco:proxy-vouchers`) と紙の券だけ。サーバーは関わらない                        | 7・30・90 日 (`VOUCHER_DAYS`)                                   | 加盟店                                                     |

4 種類を 1 つにまとめないのは、答えを持つ者と、答えを渡す条件がそれぞれ違うからだ。備え募金は D1 に置いた答えを地震で公開する。給付とマッチングは答えを保存せず、渡す前の確認 (給付は法令ルール、マッチングは台帳の寄付) が違う。商品券はサーバーを通さない。取引を組む関数 (`src/xrpl/escrow.ts`) と、期限切れのものを取り戻す画面 (`src/ui/Receivables.tsx`) は 4 種類で共有している。

ほかにエスクローの形をとらないもの: 合意の上の返金は `Payment` (Memo `control`)、早い寄付への返金ボーナスは `Check`、地域の商品券 (MPT) は `tfMPTCanEscrow` を立てず、エスクローに入れない。

## 共通の決まり

- 組み合わせ: xrpl.org の EscrowCreate は、`FinishAfter`・`Condition`・`CancelAfter` の組み合わせを表で決めている。条件だけで期限の無い形は無い。xrpeco は「Conditional with expiration」(`Condition` と `CancelAfter`) を使う。
- 条件の型は `PREIMAGE-SHA-256` だけ (xrpl.org EscrowFinish)。32 バイトの答えから、条件 `A0258020<SHA-256>810120` と答え `A0228020<答え>` を作る (`src/xrpl/condition.ts`)。
- 答えは `EscrowFinish` で台帳に載り、誰でも読める。だから同じ条件を 2 つのエスクローに使わない。例外は備え募金で、一斉に解放するために箱で 1 つを共有する。宛先は作るときに箱へ固定されるので、答えが知られてもお金は箱にしか届かない。
- 手数料: 答えの付いた `EscrowFinish` は「330 drops と、答えの元 (preimage) 16 バイトごとに 10 drops」(基準手数料が 10 drops のとき、xrpl.org EscrowFinish)。32 バイトの答えなら基本の取引 35 件分 (`finishFeeUnits`)。電波のある送信は、送る直前に `fee` の `open_ledger_fee` を読み、`Fee = max(finishFee, 35 × open_ledger_fee)` にする (`src/xrpl/send.ts`、Batch の内側と同じ数え方)。`finishFee` は基準を 15 drops と見た 525 drops (下限 500 drops)。圏外で署名する受け取りは台帳を読めないので、この値か、混雑を見込んで基準を 28 drops と見た 980 drops (`buildOfflineClaim` の `congested`) を付ける。980 drops は、中継する人が受け付ける上限 1000 drops (`OFFLINE_FEE_MAX_DROPS`) に収まる。
- 組み方: 電波のある受け取りも圏外の受け取りも、`EscrowFinish` は `escrowFinishTx` (`src/xrpl/escrow.ts`) 1 つで組む。圏外のものは同じ関数に `Sequence: 0`・`TicketSequence`・`CredentialIDs` を足させ、`Fee` を `finishFee` にする。
- 誰が送れるか: `EscrowFinish` は誰でも送れる。ただし宛先が `DepositAuth` を有効にしていれば、宛先本人か、宛先が前もって許した口座だけが通る (xrpl.org Deposit Authorization)。`EscrowCancel` は `CancelAfter` を過ぎれば誰でも送れ、お金は作った人へ戻る (RLUSD の例外は次の項目)。期限は、一つ前の台帳が閉じた時刻で判定する。その時刻が `CancelAfter` を過ぎると、受け取りは `tecNO_PERMISSION` で断られ、取り戻しが通る。
- 高齢世帯の `DepositAuth`: 代理人だけが受け取りを送れるように、高齢・圏外の世帯は `DepositAuth` を有効にし、`ECO_DAIRI` の保有者を事前承認する (`src/relief/ledger.ts` の `setUpProxyClaims`)。代わりに、その口座は事前承認していない相手からの `Payment` をすべて断る。家族や近所からの寄付、RLUSD、商品券、圏外の支払いも届かない (xrpl.org Deposit Authorization の「Precise Semantics」)。この制限が守るものは小さい。`EscrowFinish` が払える先は作成時に決めた宛先だけで、受け取りコードを持つ他人にできるのは、世帯へ早く届けることだけ。それでも残すのは、資格の無い人の受け取りを台帳が `tecNO_PERMISSION` で断るところを、デモで見せるため。本番では、給付を受けるだけの口座を世帯ごとに分けるか、届くはずの相手 (商品券の発行者、家族) も `DepositPreauth` で許す。
- RLUSD (XLS-85): 発行者が `lsfAllowTrustLineLocking` を立てている間だけ作れる。発行者自身は作れず、作る人には RLUSD のトラストラインが要る。作る時点で、作る人か宛先のラインが凍結されていれば (個別・全体・深い凍結のどれでも) `tecFROZEN` になる。宛先にラインが無いとき、受け取りの取引でラインが作られるのは、発行者が許可を求めず、かつ受け取りを送るのが宛先本人のときだけ。第三者が送ると `tecNO_LINE` になり、宛先のラインの上限を超える額も受け取れない (`tecLIMIT_EXCEEDED`)。受け取りを止める凍結は深い凍結だけで、取り戻し (`EscrowCancel`) はどの凍結でも通る。取り戻しにも同じ決まりがあり、作った人がラインを消していると、ラインが作り直されるのは作った人本人が送ったときだけで、第三者 (keeper など) が送ると `tecNO_LINE` になる。発行者が送金手数料 (`TransferRate`) を設けていれば、作った時点の率が記録され、受け取りのときに額から差し引かれる (今の率のほうが低ければそちら)。テストネットの RLUSD 発行者は送金手数料を設けておらず、許可も求めない (`account_info`)。出典: XLS-85、rippled の `EscrowHelpers.h`・`EscrowFinish.cpp`・`EscrowCancel.cpp` (https://github.com/XRPLF/rippled/tree/develop/src/libxrpl/tx/transactors/escrow)。

## 備え募金

```mermaid
sequenceDiagram
  actor D as 寄付者
  actor O as 箱の主催者
  participant S as サーバー
  participant L as XRPL 台帳
  D->>L: EscrowCreate (XRP または RLUSD、Condition、CancelAfter、Memo sonae)
  Note over D,L: 手数料: 寄付者 / 準備金: Escrow 1 枠を寄付者が保持 (EscrowFinish か EscrowCancel で解放)
  Note over D,L: RLUSD でも、預け入れる時点で箱に RLUSD のトラストラインは要らない。発行者が箱のラインを凍結していれば (深い凍結に限らない) 預け入れは tecFROZEN で止まる
  Note over S: 解放の答え (fulfillment) は箱を作るときに作り、解放まで見せない
  alt 震度 6 弱以上の地震、または訓練で解放
    S->>S: 解放を D1 に記録し、答えを箱のページに出す
    S->>L: 検証用口座が箱へ ECO_KAIHO を発行する (CredentialCreate、credentials.md の「備え募金の解放」)
    O->>L: EscrowFinish を 8 件ずつ Batch (INDEPENDENT、Memo なし)
    L-->>O: 届いたものは残り、失敗分だけ個別に結果が出る
    Note over O,L: 手数料: 箱の主催者 (条件付きは finishFee 加算) / 準備金: 成功した Escrow ごとに寄付者の 1 枠を解放。RLUSD で箱にラインが無ければ、台帳がこの取引でラインを作り、その 1 枠 (0.2 XRP) を箱が持つ
  else 解放されないまま期限を過ぎた
    D->>L: EscrowCancel (寄付者が自分の預け入れを戻す、Memo なし)
    Note over D,L: 手数料: 寄付者 / 準備金: Escrow 削除で寄付者の 1 枠を解放
  end
```

コード: `src/campaign/ui/SonaePanel.tsx`、`src/fate/server.ts`、`crons/_quake.ts`、`src/xrpl/escrow.ts` (`escrowCreateTx`、`escrowFinishTx`、`escrowCancelTx`)。

解放の判断 (`matchQuake`) は [architecture.md](../architecture.md#備え募金と地震による解放) の図にある。

## 災害救援金: 給付の受け取り

```mermaid
sequenceDiagram
  participant D as 支援団体の口座 (国・県・国際)
  participant S as サーバー
  participant H as 世帯
  participant P as 代理人
  participant L as XRPL 台帳
  S->>S: 法令ルールで各層の額を決め、条件 (Condition) を作る
  loop 層ごと
    D->>L: EscrowCreate RLUSD (Destination 世帯、CancelAfter、Memo relief)
  end
  Note over D,L: 手数料: 各支援団体 / 準備金: Escrow 1 枠を支援団体が保持 (Finish か Cancel で解放。デモでは寄付者・世帯の鍵もサーバーが署名)
  S-->>H: 受け取りコード (答え) を渡す
  Note over H,L: EscrowFinish の宛先は作成時に世帯へ固定。受け取りコードを持つ人なら誰でも送れ、お金は世帯へ届く (高齢世帯は DepositAuth により、世帯本人と ECO_DAIRI の保有者だけ)
  alt 世帯が受け取る
    H->>L: EscrowFinish (答え、Memo release)
    Note over H,L: 手数料: 世帯 (finishFee 加算) / 準備金: Escrow 削除で支援団体の 1 枠を解放
  else 高齢・低電波の世帯は代理人が受け取る
    P->>L: EscrowFinish (答え、CredentialIDs に ECO_DAIRI、Memo release)
    Note over P,L: 手数料: 代理人 (finishFee 加算) / 準備金: Escrow 削除で支援団体の 1 枠を解放
  end
  L-->>H: CancelAfter を過ぎていれば拒否 (tec)。そうでなければ世帯へ届く
```

コード: `src/relief/engine.ts` (`buildDisbursementEscrows`、`buildClaimTx`)、`src/relief/ledger.ts` (`createGrantEscrows`、`claimGrant`、`claimByProxy`)、`src/xrpl/escrow.ts`。

Memo `relief` の項目 (`buildDisbursementEscrows`、1 KB まで):

| 項目                  | 中身                                                                                                              |
| --------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `act`                 | 区の支援法施行令の号                                                                                              |
| `damage`、`plan`      | 罹災証明の区分と再建方式                                                                                          |
| `donor`、`yen`、`use` | 支援団体、その層の額 (円)、使い道の表示                                                                           |
| `event`、`zone`       | 災害と区                                                                                                          |
| `person`              | 住民 ID の、サーバーの秘密 (`RELIEF_DEMO_SEED`) で作った鍵付きコミットメント (前の給付は `govHash`)               |
| `orc`                 | AI の被害判定の証明 (`/api/relief-oracle`) の SHA-256。証明ができる前の給付には無く、検証では NOT RECORDED と出る |

`/api/relief-ledger` の操作 (誰が何に署名するか) とエスクローを作る前の確認は [architecture.md](../architecture.md#災害救援金の-4-層)、額の決め方は [architecture.md](../architecture.md#給付の法令ルール) の図にある。

代理の受け取りを準備する前に (`setUpProxyClaims`、`src/relief/ledger.ts`)、世帯の RLUSD のトラストラインを読む。代理人が送る受け取りではラインが作られない (XLS-85) ので、無ければ準備せず、`/api/relief-ledger` は 409 `no_trust_line` を返して世帯本人の `TrustSet` を求める (`NoTrustLineError`)。デモの口座は開設 (`openDemoAccounts`、`src/demo/ops.ts`) でラインを張る。

台帳が断ると分かっている受け取りは、アプリが送る前に止める。期限を過ぎた給付は `expired_ready` になり (`escrowsFromAccountTx`、`src/relief/ledger.ts`)、`/api/relief-ledger` は `escrowed` でない給付の受け取りを 409 `not_claimable` で断る。代理の受け取り (`claimByProxy`) は、受け入れ済みで期限内の `ECO_DAIRI` でだけ送る。圏外の代理の受け取りは、署名する前に期限切れの給付を `isClaimExpired` (`src/relief/offlineClaim.ts`) で止め、世帯の `DepositPreauth` のうち `ECO_DAIRI` の資格で許可したもの (`AuthorizeCredentials`) だけを読んで署名に使う。署名のときは期限内でも、中継する人が送る前に期限や資格の期限が過ぎれば、台帳が断り、手数料と Ticket は使われる ([圏外の受け取り](#災害救援金-圏外の受け取り))。救援の画面は、高齢・低電波の世帯の行に「代理で受け取る」だけを出す (`escrowRowAction`、`src/relief/ui/EscrowMonitorTable.tsx`)。`DepositAuth` を有効にした世帯 (高齢・低電波の世帯) では、世帯本人でも資格の持ち主でもない口座からの受け取りを、台帳が `tecNO_PERMISSION` で断る。ほかの世帯の給付は、受け取りコードを持つ人なら誰でも送れ、お金は世帯に入る。

## 災害救援金: 圏外の受け取り

```mermaid
sequenceDiagram
  actor P as 代理人 (圏外)
  participant R as 中継する人 (電波あり)
  participant L as XRPL 台帳
  P->>L: 電波のあるうちに TicketCreate (5 枚)
  Note over P,L: 手数料: 代理人 / 準備金: Ticket 1 枚ごとに代理人が 1 枠保持 (消費で 1 枠解放)
  Note over P: 圏外で EscrowFinish に署名する (Sequence 0、Ticket、CredentialIDs、LastLedgerSequence なし)
  P->>R: QR で署名済みの取引を渡す
  R->>L: 署名済みの取引をそのまま送る
  Note over P,L: 手数料: 代理人 (finishFee 加算、中継者は払わない) / 準備金: Ticket 1 枠は成否を問わず解放。成功時は支援団体の Escrow 1 枠も解放
  alt 期限内で、資格も有効
    L-->>R: tesSUCCESS。世帯へ届く
  else 期限切れか資格が失効
    L-->>R: tec で拒否。手数料と Ticket は使われる
  end
```

コード: `src/relief/offlineClaim.ts` (`prepareOfflineClaim`、`buildOfflineClaim`)、`src/xrpl/offline.ts` (`ticketCreateTx`)。

## 災害救援金: 期限切れの返還

```mermaid
sequenceDiagram
  participant K as 返還係 (毎分の cron)
  participant L as XRPL 台帳
  participant A as 誰でも (閲覧者のウォレットなど)
  K->>L: 寄付者のエスクローを読み、期限から 60 秒過ぎたものがあるか調べる
  loop 期限切れの給付 (1 回に最大 20 件、8 件ずつ)
    K->>L: EscrowCancel を Batch (INDEPENDENT、Memo return、reason は expired)。1 件だけのときは Batch にせず単独で送る
  end
  L-->>K: 寄付者へ戻る (台帳は直前のレジャーの閉鎖時刻が CancelAfter を過ぎてから通す。返還係は 60 秒待つので、期限の 1〜2 分後になる)
  Note over K,L: 手数料: 送信者 (返還係または誰でも。Batch は外側が基準手数料 2 件分と内側の分をまとめて払う) / 準備金: Escrow 削除で元の支援団体の 1 枠を解放
  Note over A,L: 同じ EscrowCancel は誰が送っても通る。閲覧者は自分のウォレットで CancelAfter の直後から送れる
  A->>L: EscrowCancel (期限切れのもの)
```

- 台帳が `EscrowCancel` を通すのは、直前に閉じたレジャーの閉鎖時刻が `CancelAfter` を過ぎてから (xrpl.org EscrowCancel)。壁時計で期限ちょうどに送っても失敗しうる (`tecNO_PERMISSION`)。行のボタンは待たずに送り、「まとめて返す」は 10 秒、返還係は 60 秒 (`KEEPER_GRACE_SECONDS`) 待つ。
- INDEPENDENT の Batch なので、内側の取引はそれぞれ自分の結果を持つ。1 件が失敗しても残りは通る (xrpl.org Batch: 内側は 2〜8 件、各 `Fee` は `"0"`、外側の手数料は基準手数料 2 件分と内側の手数料の合計)。
- `tecNO_TARGET` はエスクローがもう無いという意味で、閲覧者が先に戻したときに起きる。返還係はこれを返還済みとして扱い、失敗に数えない。
- cron は返還ごとにハッシュと結果をログに出す。画面の「期限切れをまとめて返す」は、戻せなかったエスクローだけを支援団体名と結果コードで示す。

コード: `crons/relief.ts`、`src/relief/ledger.ts` (`cancelExpiredGrants`)、`src/relief/engine.ts` (`buildReclaimTx`)、`src/xrpl/batch.ts` (`sendInBatches`、`submitBatch`)、`src/xrpl/escrow.ts` (`escrowCancelTx`、`canCancelEscrow`)。

## 災害救援金: 受領証 (DynamicNFT)

```mermaid
sequenceDiagram
  participant C as 毎分の cron (返還を 1 件も通さなかった分だけ)
  participant F as 支援団体の口座
  participant L as XRPL 台帳
  C->>L: 3 つの支援団体の account_nfts と、最新の account_tx 1 ページを読む
  alt 受領証のない給付
    F->>L: NFTokenMint (Flags は tfMutable だけ、NFTokenTaxon 0x524350、URI xrpeco:relief:locked:<EscrowCreate>)
  else 受領証が locked のまま、エスクローが受け取られたか返還された
    F->>L: NFTokenModify (同じ NFTokenID、URI xrpeco:relief:claimed か returned:<EscrowCreate>:<EscrowFinish か EscrowCancel>)
  end
  Note over F,L: 手数料: 支援団体 / 準備金: 支援団体の NFTokenPage 1 つ 0.2 XRP (1 ページに 32 枚まで)
```

- 発行して持つのは、そのエスクローを作った支援団体。受領証は、支援団体自身が各給付の行き先を台帳に残す公開の記録で、お金を動かすのはエスクロー。持ち主はいつでも自分の NFT を焼却できる (xrpl.org NFTokenBurn) ので、確かめるときはエスクローの取引を見る。
- 誰にも渡さない。NFT がほかの口座へ移るのは、受け手が `NFTokenAcceptOffer` で受け入れたオファーを通じてだけ (xrpl.org NFTokenMint の `Destination`)。受け入れられないオファーは、出した口座の準備金を 1 件 0.2 XRP ずつ抱え続ける (xrpl.org NFT Reserve Requirements)。
- `tfTransferable` を付けないので、移せるのは発行者へか発行者からだけ (xrpl.org Non-Transferable Tokens)。支援団体が自分でオファーを出せば手放せるので、手元に残すのは当アプリの方針で、台帳の規則ではない (当アプリはオファーを出さない)。`NFTokenModify` を送れるのは発行者か、発行者が許した口座だけで、`tfMutable` で作った NFT に限る (xrpl.org NFTokenModify)。testnet では DynamicNFT が有効 (`feature` RPC で `enabled: true`)。
- URI は 256 バイトまで (xrpl.org NFTokenMint)。受領証の URI は `xrpeco:relief:<locked|claimed|returned>:<EscrowCreate のハッシュ>[:<EscrowFinish か EscrowCancel のハッシュ>]` で、locked は 85 バイト、claimed は 151 バイト、returned は 152 バイト。
- 送るのは、返還係が返還を 1 件も通さず、損害オラクルがモデルを呼ばなかった分だけ。1 回に 2 件まで (送信 1 件で Workers の subrequest をおよそ 12 使い、上限は 50)、支援団体ごとに 1 件、古い順。エスクローを作る要求と同じ `ESCROW_SLOT` を持って署名するので、給付の Sequence を奪わない。
- 二重に発行しない: 受領証を読んだレジャーの Sequence で送る。同じ台帳を読んだ別の実行は同じ Sequence を使うので、片方は `tefPAST_SEQ` で断られる。断られた側は台帳を読み直し、まだ要るときだけもう 1 度送る。
- 2026-12-09 00:00 (JST) より前の給付には作らない。支援団体の最新 200 件の履歴だけを読むので、それより古い給付や決着は見ない。
- 見る: `GET /api/relief-receipts` (`?escrow=<EscrowCreate のハッシュ>` で 1 件)。各受領証の今の状態、これまでの URI (発行と書き換え)、エクスプローラーの NFT ページ (`https://testnet.xrpl.org/nft/<NFTokenID>`) を返す。

testnet の例 (同じ世帯への給付 2 件):

- 国の基金: [NFT](https://testnet.xrpl.org/nft/0010000002E422FF81034F8BA8979A23169C8407ACDCA1581F95A9AC0003B061)。[`NFTokenMint`](https://testnet.xrpl.org/transactions/21523413B0A70F0BA4D7B61C06FB84FCDBD49048572938ED1E7B9701C33873A9) (locked) → 期限切れで [`EscrowCancel`](https://testnet.xrpl.org/transactions/36219E23D4EC8AED663330E2F19ECB0D331720AA24782EA5D79C68F78C242EDA) → [`NFTokenModify`](https://testnet.xrpl.org/transactions/9D422F6AF729B95CEFCE605FFE461DCE1EA29DB7A9423EE3415268B4A6EE0164) (returned)。
- 都道府県の基金: [NFT](https://testnet.xrpl.org/nft/001000006CF3BB249C231B2E65220F2E5EBA39194DC829FF7B0D6C500003B065)。[`NFTokenMint`](https://testnet.xrpl.org/transactions/8CF51FC7953DA6C47119EE5C7B80348981341F7043FC0D98D9EAEEE432AA9470) (locked) → 世帯の [`EscrowFinish`](https://testnet.xrpl.org/transactions/C2C782EB81D865FE0BA2B1BF662F07A2E4B8AF6E10A6E2927E5ECA16572E7B76) → [`NFTokenModify`](https://testnet.xrpl.org/transactions/CB365A5D221B62237C28F3231AF4B2EFBC93C6B02DC2CD76BBA3FAD9BD593A33) (claimed)。

コード: `crons/relief.ts`、`src/relief/receipts.ts` (`syncReceipts`、`readReceiptBook`)、`routes/api/relief-receipts.ts`。

## マッチング寄付

```mermaid
sequenceDiagram
  actor S as スポンサー
  actor D as 寄付者
  participant O as 箱 (主催者)
  participant A as アプリ (/api/match)
  participant L as XRPL 台帳
  S->>A: 口の数を伝え、口ごとの条件を受け取る
  A-->>S: 条件 (Condition) はサーバーの秘密から導く
  S->>L: EscrowCreate を 8 件ずつ Batch (ALL_OR_NOTHING、Memo match、Destination 箱)
  Note over S,L: 手数料: スポンサー (Batch 外側で一括) / 準備金: 1 口 (Escrow) ごとにスポンサーが 1 枠保持 (Finish か Cancel で解放)
  D->>L: 箱へ XRP の Payment (寄付)
  D->>A: 1 口分の寄付の hash を送る (最大 12 件)
  A->>L: 口の Escrow と寄付を台帳で確かめる (箱宛て、XRP、確定済み、同じ寄付者、主催者側の寄付ではない、口の額以上)
  A-->>D: 答え (fulfillment)
  D->>L: EscrowFinish (答え、Memo match の gifts に寄付の hash)
  L-->>O: 口の XRP が箱へ届く (主催者は何も送らず、受け取るだけ)
  Note over D,L: 手数料: 寄付者 (finishFee 加算) / 準備金: Escrow 削除でスポンサーの 1 枠を解放
  alt 解放されないまま期限
    S->>L: EscrowCancel (口がスポンサーへ戻る)
    Note over S,L: 手数料: スポンサー / 準備金: Escrow 削除でスポンサーの 1 枠を解放
  end
```

コード: `src/match/match.ts` (`countMatchReleases`)、`routes/api/match.ts`、`src/campaign/ui/MatchPanel.tsx`、`src/xrpl/escrow.ts`、`src/xrpl/batch.ts`。

- 箱の口座が `DepositAuth` を有効にしていると、寄付者が送る `EscrowFinish` を台帳が断る (`tecNO_PERMISSION`、xrpl.org Deposit Authorization)。だから `/api/match` は口の条件を渡す前に箱の `account_info` を読み、`lsfDepositAuth` が立っていれば 409 `deposit_auth` で断る。読めなければ 503。
- 画面の「これまでに届いた口」は、箱の `account_tx` のうち、確定して成功した、Memo `match` の `EscrowFinish` で、箱宛ての Escrow を消したものの数 (`countMatchReleases`)。D1 の `match_escrow` と `match_release` は、同じ口や同じ寄付を 2 度渡さないための控えとしてだけ使う。

答えを渡すかどうかの判断 (`organizer_gift`、`mixed_donors` など) は [architecture.md](../architecture.md#マッチング寄付) の図にある。

## 紙の商品券

```mermaid
sequenceDiagram
  actor S as 送る人
  actor P as 券を渡す人
  actor M as 加盟店
  participant L as XRPL 台帳
  S->>L: EscrowCreate (Destination 加盟店、Condition、CancelAfter は 7・30・90 日、Memo なし)
  Note over S,L: 手数料: 送る人 / 準備金: Escrow 1 枠を送る人が保持 (Finish か Cancel で解放)
  S-->>P: 紙の券 (答え、名前、送る人、加盟店) を渡す
  P-->>M: 券を店に出す
  M->>M: 券を読み、Destination が自分の口座か確かめる
  M->>L: EscrowFinish (答え、Memo なし)
  L-->>M: XRP が加盟店へ届く
  Note over M,L: 手数料: 加盟店 (finishFee 加算) / 準備金: Escrow 削除で送る人の 1 枠を解放
  alt 使われないまま期限
    S->>L: EscrowCancel (送る人へ戻る)
    Note over S,L: 手数料: 送る人 / 準備金: Escrow 削除で送る人の 1 枠を解放
  end
```

コード: `src/proxy/voucher.ts` (`voucherCreateTx`)、`src/proxy/ui/ProxyVoucherCards.tsx`、`src/xrpl/escrow.ts`、`pages/proxy.tsx`。

紙の券の答えは券面に平文で書く。券を見た人は先に `EscrowFinish` を送れるが、宛先は加盟店に固定されているので、お金は加盟店にしか届かない。加盟店の画面は、券のエスクローが既に無いとき、加盟店の `account_tx` からその券を受け取った `EscrowFinish` を探し、見つかれば「この店へ支払い済み。品物を渡してください」と出す。見つからなければ「使用済みか取り戻し済み」と出す。

## 端の場合

- `escrowCreateTx` の `finishAfter` は今どこからも渡されない。2 段階の給付 (ROADMAP の中期 #5、`FinishAfter` で後の段を止める) で使うので残す。`finishDate` は他人が作ったエスクローの表示 (`src/ui/IncomingEscrows.tsx`) で使う。
- RLUSD の受け取りでトラストラインが作られる場合と作られない場合は [共通の決まり](#共通の決まり) の RLUSD の項目、代理の受け取りの前の確かめは [災害救援金: 給付の受け取り](#災害救援金-給付の受け取り)、`DepositAuth` の箱は [マッチング寄付](#マッチング寄付)、券面の答えは [紙の商品券](#紙の商品券) にある。
