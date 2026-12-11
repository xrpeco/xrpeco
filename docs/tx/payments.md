# 支払いと寄付

エスクロー以外でお金を動かす取引の流れ。寄付、返金ボーナス、圏外の支払い、前払いチャネル、委任、出金と使い道の報告、まとめ送り、返金と補充、テストネットの配布。共通の決まりは [transactions.md](../transactions.md)、図の読み方は [取引の流れ](../transactions.md#取引の流れ) にある。

## 寄付

```mermaid
sequenceDiagram
  actor D as 寄付者
  participant A as アプリ
  participant L as XRPL 台帳
  opt 箱や寄付者が RLUSD を使う場合 (未設定の口座)
    A->>L: TrustSet (公式 RLUSD 発行者、上限既定 100000)
    Note over A,L: 手数料: 送信口座 / 準備金: 送信口座に 1 枠 (残高 0・既定状態に戻して削除すると解放)
  end
  D->>A: 額と使い道を選ぶ (任意資産なら払う資産も。AI 提案 prepare_donation や掲載団体への直接寄付も含む)
  opt 任意資産で払い、XRP か公式 RLUSD で届ける
    A->>L: ripple_path_find で最安の経路を聞く
    L-->>A: 経路と見積もり
    Note over A: SendMax = 見積もり +1%。DeliverMin と部分払いは付けない
  end
  A->>L: autofill して simulate (ここで断れば署名前に止まる)
  A-->>D: 額と宛先を確認 (メインネットのみ)
  D->>A: パスキーで署名
  A->>L: submit して結果を待つ (Payment)
  L-->>A: tesSUCCESS。それ以外は例外で止まる (tecPATH_PARTIAL、tecPATH_DRY など)
  Note over D,L: 手数料: 寄付者 / 準備金: 新規オブジェクトなし (未開設の宛先口座を開くときは基本準備金 1 XRP 以上が必要)
```

コード: `src/xrpl/gift.ts` (`giftPayment`)、`src/xrpl/rlusd.ts` (`rlusdGiftPayment`)、`src/xrpl/escrow.ts` (`trustSetRlusdTx`)、`src/campaign/donation.ts`、`src/xrpl/rlusdQuote.ts`、`src/directory/curated.ts` (`directPayment`)、`src/agent/tools.ts` (`prepareDonationTool`)、`src/xrpl/send.ts`。

## 返金ボーナス

```mermaid
sequenceDiagram
  actor S as スポンサー
  actor D as 早く備えた寄付者
  participant L as XRPL 台帳
  S->>L: CheckCreate を 8 件ずつ Batch (INDEPENDENT、宛先は寄付者、Memo bonus)
  Note over S,L: 手数料: スポンサー (Batch 外側で一括) / 準備金: Check 1 件ごとにスポンサーが 1 枠保持 (換金か取り消しで解放)
  alt 期限までに受け取る
    D->>L: CheckCash (寄付者の鍵で、Amount は SendMax と同じ)
    Note over D,L: 手数料: 寄付者 / 準備金: Check 削除でスポンサーの 1 枠を解放
  else 期限を過ぎた
    S->>L: CheckCancel (8 件ずつ Batch)
    Note over S,L: 手数料: 送信者 (スポンサー、期限後は誰でも可) / 準備金: Check 削除でスポンサーの 1 枠を解放
  end
```

コード: `src/campaign/bonus.ts` (`bonusCheckTx`、`checkCashTx`、`checkCancelTx`)、`src/campaign/ui/BonusPanel.tsx`、`src/ui/Receivables.tsx`。

## 圏外の支払い

```mermaid
sequenceDiagram
  actor P as 払う人
  actor M as 店
  participant L as XRPL 台帳
  P->>L: 電波のあるうちに TicketCreate (5 枚)
  Note over P,L: 手数料: 払う人 / 準備金: Ticket 1 枚ごとに払う人が 1 枠保持 (5 枚で 1 XRP。消費で 1 枠解放)
  Note over P: 圏外で Payment に署名 (XRP・RLUSD・MPT。Sequence 0、Ticket、Fee 100 drops か混雑時の 1,000 drops、LastLedgerSequence なし)
  P-->>M: QR で署名済みの取引を見せる
  Note over M: 署名、宛先、資産、上限 (20 XRP / 100 RLUSD / 100,000 MPT)、この端末で未使用の Ticket を確かめる。残高は見えない
  M->>M: 受け付けて「署名は正しい。残高は電波が戻るまで分からない」と 1 回の上限を表示する
  M->>L: 電波が戻ったら送る (払う人の端末でも店でもよい)
  Note over P,L: 手数料: 払う人 (署名した Fee、中継する店は払わない) / 準備金: 成否 (tes/tec) を問わず消費した Ticket 1 枠が解放
  alt 残高がある
    L-->>M: tesSUCCESS
  else 残高が足りない
    L-->>M: tecUNFUNDED_PAYMENT。手数料と Ticket は使われる
  else 同じ Ticket が先に使われた
    L-->>M: tefNO_TICKET または tefPAST_SEQ。台帳の結果を確かめる
  end
  opt 署名していない未使用 Ticket の準備金を戻す
    P->>L: AccountSet (Sequence 0、TicketSequence、Memo void)
    Note over P,L: 手数料: 払う人 / 準備金: 未使用 Ticket 1 枠を解放
  end
```

コード: `src/xrpl/offline.ts` (`ticketCreateTx`、`ticketCancelTx`、`buildOfflinePayment`、`buildOfflineRlusdPayment`、`buildOfflineMptPayment`、`paymentRequestUri`、`checkOfflinePayment`、`flushOutbox`)、`src/xrpl/ledgerRules.ts` (`refreshBaseFee`、`offlineFeeNear`)、`src/ui/PayPrepare.tsx`、`src/ui/OfflineFeeSelect.tsx`、`src/ui/OfflineAccepted.tsx`、`pages/pay.tsx`、`pages/receive.tsx`。

- 店の QR: 店が額を入れると `xrpl:<アドレス>?amount=<XRP>` を出し (`paymentRequestUri`)、払う人の画面は `parseXrplAddress` (`src/xrpl/schemas.ts`) で額を読むので打たずに済む。額が無ければアドレスだけ。額を入れられるのは XRP だけ。
- 手数料: `Fee` は署名のあとで変えられない。電波のあるうちに `FeeSettings` の基準手数料と `fee` メソッドの `open_ledger_fee` を読み、大きい方を端末に控える (`refreshBaseFee`。混雑は基準手数料ではなく open ledger の手数料の上昇に出る: xrpl.org Transaction Cost。testnet は `BaseFee` を 16 進の文字列で、mainnet は `BaseFeeDrops` を 10 進の文字列で返す。`fee` が読めなければ基準手数料だけ、`FeeSettings` が読めなければ前の値を残す)。それが `OFFLINE_FEE` (100 drops) の半分 (`OFFLINE_FEE_WARN_DROPS`、50 drops) 以上なら、払う画面は混雑用の `OFFLINE_FEE_CONGESTED` (1,000 drops) を既定にして警告する。払う人は署名の前にどちらかを選べる。監視の報告 (`rulesWarnings`) の `offline_fee_near` は基準手数料だけを見る。
- 受け付けたあとの表示: 店にも払う人にも「どちらかに電波が戻り、このアプリを開いていれば送られる。残高が足りないか、この支払いが先に使われていれば戻され、Bounced と表示される」と出す。残高不足で戻ったとき (`tecUNFUNDED_PAYMENT` などの `tec`) は台帳に載るので、Ticket と手数料は使われる (xrpl.org Transaction Results)。Ticket が先に使われていたとき (`tefNO_TICKET`) は台帳に載らず、手数料もかからない。
- 店の確認: 運ばれた取引の `Fee` が `OFFLINE_FEE_MAX_DROPS` (1,000 drops) を超えれば `fee_too_high` で断る。払う人の XRP を手数料で燃やさせないため。

送り直しの判断 (`sent`・`bounced` など) は [architecture.md](../architecture.md#端末の預かり箱と送り直し) の図にある。

## 前払いチャネル

```mermaid
sequenceDiagram
  actor P as 払う人
  actor M as 店 (受け手)
  participant L as XRPL 台帳
  P->>L: PaymentChannelCreate (預ける額、店宛て、チャネル用の公開鍵、SettleDelay 3 日か 7 日、CancelAfter 30 日)
  Note over P,L: 手数料: 払う人 / 準備金: PaymentChannel 1 枠 + 預託 XRP を払う人が保持 (チャネル閉鎖で解放)
  loop 圏外で払うたび
    Note over P: チャネルの鍵で、累計額に署名する (台帳取引なし)
    P-->>M: 署名を QR で渡す (eco:claim:...)
  end
  alt 店が電波のある所にいる
    M->>L: PaymentChannelClaim (累計額と署名)
  else 店も圏外
    M->>M: 先に作った Ticket で PaymentChannelClaim に署名 (Sequence 0、LastLedgerSequence なし)
    M-->>L: 電波のある誰かが QR から送る (先に届いた方が通る)
  end
  L-->>M: 累計額まで店へ届く
  Note over M,L: 手数料: 店 / 準備金: チャネル継続のため払う人が 1 枠を保持したまま
  opt チャネルを閉じる・回収する
    alt 払う人が閉じる (期限前)
      P->>L: PaymentChannelClaim tfClose (SettleDelay の 3 日か 7 日の後に閉じ、残りが戻る)
    else 店が閉じる
      M->>L: PaymentChannelClaim tfClose (すぐに閉じ、残りが戻る)
    else CancelAfter を過ぎている
      Note over P,L: 期限が過ぎても、チャネルは台帳に残り、資金と準備金は動かない
      P->>L: PaymentChannelClaim (画面の Close / reclaim。PaymentChannelFund でも同じ)
      L-->>P: 期限切れを見てチャネルを閉じ、未使用の XRP が戻る
    end
    Note over P,L: 手数料: 送った側 / 準備金: 閉鎖が済んだとき、払う人の 1 枠と未使用 XRP を解放
  end
```

コード: `src/xrpl/paychan.ts` (`paymentChannelCreateTx`、`paymentChannelClaimTx`、`paymentChannelCloseTx`、`exportChannelBackup`、`restoreChannelBackup`)、`src/xrpl/offline.ts` (`buildOfflineChannelClaim`)、`src/ui/ChannelCard.tsx`、`pages/receive.tsx`。

- 相手のアドレスは QR で読める。
- `CancelAfter` も `Expiration` も無いチャネル (ほかのウォレットで作ったもの) にも、払う人には `tfClose` のボタンが出る (`SettleDelay` のあとに閉じる)。
- `SettleDelay` は作るときに 3 日 (`DEFAULT_SETTLE_DELAY_SECONDS`) か 7 日 (`LONG_SETTLE_DELAY_SECONDS`) を選ぶ。7 日なら店は長く圏外でいられるが、払う人が閉じて取り戻すまでの待ちも 7 日になる。店が新しい支払いを断る `stale_cache` は、そのチャネル自身の `SettleDelay` から余裕 1 日を引いて数える。
- チャネルで署名した累計と鍵の元 (`eco:paychan-nonces`) は、紙のウォレットのバックアップには入らない。チャネルの欄が `eco:paychan-backup:…` の 1 行を出し、別の端末で貼ると取り込む (累計は増える方だけ残す)。この行だけではお金は動かない。
- 署名した累計は、店が読み取る前に払ったものとして記録する (店がもう QR を持っているかもしれないので、次の署名がそれを下回ってはいけない)。累計が台帳のチャネルの `Balance` を超えている間は、チャネルの欄に「署名済み、台帳ではまだ受け取られていない額」と「最後の QR をもう一度見せる」ボタンが出る。最後の QR はチャネルごとに `eco:paychan-last-claim` に残る。読み取られなかったら新しく署名せず、同じ QR を見せ直す。
- 二重払いが起きないのは、次の 2 つがそろう場合に限る。(1) 請求は累計の額で、台帳はこれまでの支払額より多い請求だけを通す (xrpl.org PaymentChannelClaim)。店の端末は受け取った一番高い請求を覚え、それと台帳の残高より高くない請求を断る (`src/xrpl/paychan.ts` の `checkChannelClaim`、理由 `not_higher`)。この記憶は端末ごとなので、同じ店の 2 台の端末は共有しない。(2) 店がチャネルの期限 (`CancelAfter` か `Expiration`) や閉鎖より前に請求する (xrpl.org PayChannel)。アプリは期限まで 1 日 (`REDEEM_MARGIN_SECONDS`) を切ったチャネルの請求を受け取らない。
- 店の `PaymentChannelClaim` も Ticket で署名でき、運ばれた取引の検査 (`checkOfflinePayment`) と預かり箱が通す。チャネルの宛先が署名したものだけを受け付け (`not_destination`)、`LastLedgerSequence` 付きのものは断る。

## 委任 (DelegateSet)

```mermaid
sequenceDiagram
  actor O as 主催者
  actor S as 職員
  participant L as XRPL 台帳
  O->>L: DelegateSet (職員に Payment だけを許す)
  Note over O,L: 手数料: 主催者 / 準備金: Delegate 1 枠を主催者が保持 (空一覧での取り消しで解放)
  S->>L: Payment (Account は主催者、Delegate は職員)
  Note over S,L: 手数料: 職員 (送金元は主催者) / 準備金: 0 枠。100 XRP 以上または残高の半分以上は送る前にもう一度確認
  O->>L: DelegateSet (一覧を空にして取り消す)
  Note over O,L: 手数料: 主催者 / 準備金: Delegate 削除で主催者の 1 枠を解放
```

Payment 以外の許可を含む `DelegateSet` は、署名の検査が断る。

コード: `src/xrpl/delegate.ts` (`delegateSetTx`、`delegatedPaymentTx`)、`src/xrpl/keys.ts`、`src/ui/Delegation.tsx`。

## 出金と使い道の報告

```mermaid
sequenceDiagram
  actor O as 箱の主催者 (箱のウォレットのパスキー)
  actor P as 支払い先
  participant S as サーバー (/api/challenge と campaign.postUpdate)
  participant L as XRPL 台帳
  participant DB as D1
  O->>L: Payment (箱から支払い先へ、XRP か RLUSD。専用の Memo なし)
  Note over O,L: 手数料: 箱 (DelegateSet で任された職員が送るときは職員) / 準備金: 新規オブジェクトなし
  L-->>P: 支払い先へ届く
  O->>S: GET /api/challenge で使い捨てのチャレンジを取得
  O->>O: campaign.postUpdate と箱の id を、箱のウォレットで署名
  O->>S: 本文、支払いの hash (10 件まで)、写真、署名付きの証明、ログインのセッション
  S->>S: 持ち主、チャレンジの消費、署名のアドレスが箱と一致するかを確かめる
  loop 引かれた hash ごと
    S->>L: tx を読む
    alt 確定済みで、この箱から出た成功した支払い
      L-->>S: 確認できた
    else 見つからない、別の箱、支払いではない
      S-->>O: 400 で断る (報告は残さない)
    else まだ確定していない、または台帳が読めない
      S-->>O: 500 で、あとでもう一度と答える
    end
  end
  S->>DB: campaign_update に本文、hash、署名 (proof) を保存し、live で配信
  S->>S: 署名付きの報告を IPFS に固定 (失敗したら crons/_reports.ts があとで D1 の署名から固定し直す)
  Note over S,DB: 箱のページは報告ごとに署名を箱のアカウントと照らし、引いた支払いを台帳の支払いと結んで、通貨ごとに示す
```

コード: `src/fate/server.ts` (`campaign.postUpdate`、`requirePayout`)、`src/campaign/proofName.ts` (`reportSignature`)、`src/campaign/payout.ts` (`spendingPayouts`、`citeChoices`)、`crons/_reports.ts`、`src/campaign/ui/SpendingTimeline.tsx`。

## まとめて送る (Batch)

```mermaid
sequenceDiagram
  participant A as アプリ
  participant L as XRPL 台帳
  A->>A: 内側の取引を作る (Fee 0、SourceTag、続きの Sequence)
  A->>L: 外側の Batch を 1 回の署名で送る (2 件から 8 件まで)
  Note over A,L: 手数料: 送信口座が外側の Batch で一括負担 (基本手数料 × (2 + 内側の合計単位)) / 準備金: 成功した内側取引ごとに増減
  alt ALL_OR_NOTHING (寄付のまとめ送り、マッチングの口)
    L-->>A: 全部が届くか、どれも届かない
  else INDEPENDENT (返金ボーナス、備え募金の解放、商品券の回収)
    L-->>A: 届いたものは残り、失敗分は内側ごとに残る
  end
  A->>L: 内側の hash を 1 件ずつ調べる (見つからなければ適用されなかった)
```

コード: `src/xrpl/batch.ts` (`buildBatch`、`submitBatch`、`sendInBatches`)、`src/xrpl/send.ts`。

## 返金・資格取り消し・デモ補充 (`control`)

```mermaid
sequenceDiagram
  participant O as 送信口座 (返金元 / 発行者 / 模擬世帯)
  participant L as XRPL 台帳
  alt 合意の上の返金
    O->>L: Payment (Memo control action=refund、originalTxHash、reason)
    Note over O,L: 手数料: 返金元 / 準備金: 0 枠
  else 不正・重複・デモのリセットによる資格取り消し
    O->>L: CredentialDelete (発行者が削除。デモのリセットは Memo control action=revoke)
    Note over O,L: 手数料: 発行者 / 準備金: 削除時点で保持していた側 (受領前は発行者、受領後は持ち主) の 1 枠を解放
  else デモの RLUSD 補充 (testnet のみ、開いた relief Escrow が無いとき)
    O->>L: Payment RLUSD (模擬世帯 → 元の支援団体、Memo control action=refill)
    Note over O,L: 手数料: 模擬世帯 / 準備金: 0 枠
  end
```

コード: `src/xrpl/control.ts` (`refundPaymentTx`、`revokeCredentialTx`)、`src/relief/ui/ReliefFraudControls.tsx`、`src/demo/reset.ts` (`resetCredentialTx`)、`src/demo/ops.ts` (`refillDemo`)。

## テストネットのフォーセット配布とデモ準備

```mermaid
sequenceDiagram
  actor U as 利用者 (またはスタッフ)
  participant S as サーバー (/api/faucet・/api/relief-demo)
  participant D as 配布口座 (XRPL_FAUCET_SEED)
  participant F as 公開 testnet faucet
  participant L as XRPL 台帳
  U->>S: POST /api/faucet (Turnstile 検証、アドレス・IP・日次上限を D1 で原子的に予約)
  alt 配布口座の残高が 50 XRP 未満
    S->>F: 配布口座へ 1000 XRP の補充を依頼
    S-->>U: 503 refilling (少し待って再試行)
  else 配布できる
    D->>L: Payment 25 XRP (宛先は利用者のアドレス)
    Note over D,L: 手数料: 配布口座 / 準備金: 新規口座なら受取側に基本準備金 1 XRP が確保される (配布口座側のオブジェクト増減なし)
    S-->>U: 送信 hash を返す
  end
  opt デモ口座の初期開設・サンプル投入 (testnet スタッフ操作)
    S->>F: 未開設のデモ口座を開設
    S->>L: TrustSet (ドナー・世帯に公式 RLUSD) およびサンプル寄付・備え・加盟店資格・DIDSet (prodSeed)
    Note over S,L: 手数料・準備金: 各デモ口座が自分の TrustLine・Escrow・Credential・DID の分を保持
  end
```

コード: `src/xrpl/faucet.ts` (`grantTestXrp`、`fundFromPublicFaucet`)、`routes/api/faucet.ts`、`src/demo/ops.ts` (`openDemoAccounts`)、`src/demo/prodSeed.ts`。

`POST /api/faucet` が断る順序と、配るまで。

```mermaid
flowchart TD
  A["POST /api/faucet (アドレス。Turnstile を通ったあと)"] --> N{"testnet で、XRPL_FAUCET_SEED がある"}
  N -->|いいえ| X0["404 か 503"]
  N -->|はい| G{"このアドレスは配布済み (faucet_grant に行がある)"}
  G -->|はい| X1["409 already_granted"]
  G -->|いいえ| F{"口座がすでに台帳にあり、残高が 10 XRP 以上"}
  F -->|はい| X2["409 already_funded"]
  F -->|いいえ| I{"この IP の今日の配布が 20 回以上 (IP_DRIPS)"}
  I -->|はい| X3["429 ip_cap"]
  I -->|いいえ| D{"今日の配布が全体で 200 回以上 (DAILY_DRIPS)"}
  D -->|はい| X4["429 daily_cap"]
  D -->|いいえ| R["1 つの文で、アドレスの主キーと日次・IP の上限を守って行を予約 (INSERT OR IGNORE)"]
  R -->|"予約できない (同時の要求に先を越された)"| X5["その時点の理由で断る: already_granted, ip_cap, daily_cap"]
  R -->|予約できた| B{"配布口座の残高が 50 XRP 以上"}
  B -->|いいえ| X6["予約を戻し、補充を頼んで 503 refilling"]
  B -->|はい| P["Payment 25 XRP を送り、hash を行に書く"]
  P --> OK["送信 hash を返す。timeout のときは予約を残し、同じアドレスに 2 度払わない"]
```

## 圏外の支払いの決まり

### Ticket の使い方

xrpl.org の Tickets によれば、Ticket は 1 回だけ使え、同じ Ticket を使う取引の候補を複数作れても、台帳で確定するのは 1 つだけだ。1 口座の上限は 250 枚で、1 枚ごとに所有者準備金 0.2 XRP を預ける。xrpeco は `Sequence: 0` と `TicketSequence` で署名し、`LastLedgerSequence` を付けず、1 回の額に上限を置く。順番を気にせず後から送るという Ticket の使い方に沿っている。

Ticket で署名した QR に有効期限は無い。使われるまでは、誰が中継しても台帳へ送れる。

店は圏外で、払う人の残高も、その Ticket がまだ使われていないかも確かめられない。台帳は同じ Ticket を 1 回しか通さないが、店がそれを知るのは電波が戻って送ったときだ。1 回の上限は、その損を小さくするためにある。20 XRP・100 RLUSD・100,000 MPT の上限はアプリの制限で、台帳の規則ではない。

### 前払いチャネルだけにしない理由

- `PaymentChannelCreate` の `Amount` は XRP (drops) だけ (xrpl.org PaymentChannelCreate)。RLUSD、商品券 (MPT)、代理の受け取り (`EscrowFinish`) は運べない。
- 宛先は作るときに決まる。圏外になってから初めて会う店には使えない。
- 店ごとに XRP を先に預ける。どこで使うか分からない災害のときには、お金が寝る。

そのため併用する。知らない相手、RLUSD と商品券、代理の受け取りは Ticket。なじみの店で大きな額や何度もの支払いは前払いチャネル (店がチャネルの期限切れや閉鎖より前に請求し、同じ端末で受け取る限り二重払いが起きない。[前払いチャネル](#前払いチャネル))。店の画面、手数料、チャネルの扱いは [圏外の支払い](#圏外の支払い) と [前払いチャネル](#前払いチャネル) にある。
