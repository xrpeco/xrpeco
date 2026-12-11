# 状態遷移図と、確かめた規則

救援金、募金箱、圏外払いの動きを、TLA+ のモデルと図で書いたものです。モデルごとに「こうであるべき」という規則を置き、TLC (モデル検査器) で全部の状態を調べています。図の赤い状態は、規則が破れる場所です。破れる規則は不具合とは限りません。受け入れるか直すかを、人が決めるための材料です。

- 図の言葉は英語です。矢印の条件 (`[when … is …]`) は道具が英語で書きます。
- 図は「同時に成り立つこと」を領域に分けて描いています。1 つの領域の中の矢印が、その領域だけの変化です。
- モデルはコードと台帳の決まりを人が読んで書いたものです。成り立つ規則は「モデルにある操作をどう組み合わせても破れない」ことを示すだけで、コードや台帳がそのとおり動くことの証明ではありません。破れる規則の経路は、下に書いた範囲だけ testnet で動かして確かめています (救援金の、資格の失効による経路は流していません)。

| 図                          | モデル               | 成り立つ規則 | 破れる規則 |
| --------------------------- | -------------------- | ------------ | ---------- |
| [救援金 1 件](#救援金-1-件) | `ReliefGrant.tla`    | 4            | 1          |
| [募金箱](#募金箱)           | `DonationBox.tla`    | 3            | 0          |
| [圏外払い](#圏外払い)       | `OfflinePayment.tla` | 2            | 1          |

## TLC だけで確かめる

TLC 2.19 (`tla2tools.jar`、[TLA+ の配布](https://github.com/tlaplus/tlaplus/releases)) と Java (OpenJDK 27 で実行) で、モデルごとに規則を調べられます。TLC は最初に破れた規則で止まるので、規則を 1 つずつ確かめるには、`INVARIANT` を 1 行だけにした cfg を作ります。

```bash
java -cp tla2tools.jar tlc2.TLC -config docs/charts/DonationBox.cfg docs/charts/DonationBox.tla
```

確かめた結果 (TLC 2.19、規則ごとに cfg を分けて実行。終了コードは成り立つと 0、破れると 12):

- 救援金 (`ReliefGrant`): `ASignedClaimPaysOrCostsNothing` が破れる。ほかの 4 つは成り立つ。
- 募金箱 (`DonationBox`): 3 つとも成り立つ。
- 圏外払い (`OfflinePayment`): `AnAcceptedPaymentIsPaid` が破れる。ほかの 2 つは成り立つ。

破れる 2 つは、設計の穴を見せるために反例を残しています。図ではこの経路を「バグの経路」と色分けしています。

- 救援金: 代理人が圏外で署名した受け取りは、代理人の資格がその後切れていると、台帳で拒否されて手数料と Ticket を失います。圏外では資格の有無を確かめられません (`src/relief/offlineClaim.ts`)。
- 圏外払い: 店が受け付けたあとに、払う人が同じ残高を別の支払いで使うと、台帳で残高不足 (`tecUNFUNDED_PAYMENT`) になります。店は圏外で残高を見られません。

成り立つ規則は、理由ごとに読み方が違います。

- 空に成り立つ: どの状態でもその変数が真にならないので、規則は何も調べていません。`NoReturnBeforeTheDeadline` (救援金)、`NoGiftThroughThePageAfterClosing` と `NoGiftThroughThePageAfterTheDeadline` (募金箱)。返還は期限のあとにしか起きない操作として、ページからの寄付は箱が開いていて期限の前にしか受け付けない操作として書いてあるため、その状態には届きません。
- 操作の書き方で成り立つ: 変数を変える操作が、先に条件を確かめる形になっています。`NoMoneyLockedWithoutTheCredential`、`NoPayoutAfterTheDeadline`、`NoPayoutWithoutACredential` (救援金)、`AReportCitesARealPayout` (募金箱)、`NothingOverTheLimitIsAccepted` (圏外払い)。
- 操作の組み合わせで成り立つ: `ATicketPaysOnlyOnce` (圏外払い)。2 つの支払い経路が同じ Ticket を取り合い、先に使われた Ticket は後から使えません。

実際に動きを調べているのは、2 つの反例と `ATicketPaysOnlyOnce` だけです。

どのモデルも、設計 (コードと台帳の決まりを人が読んで書いたもの) を表します。アプリのコードそのものを検査してはいません。募金箱の `sinceClose` (箱を閉じたあとに口座へ届いたお金) は記録されるだけで、どの規則も見ていません。コードの動きは、各節の「確かめた動き」(testnet) を見てください。

## 救援金 1 件

佐藤さんへの救援金 1 件が、預けられてから届くか戻るまで。元にしたコードは `src/relief/ledger.ts`、`src/relief/offlineClaim.ts`、`routes/api/relief-ledger.ts` です。

```mermaid
---
title: "One relief grant for Mrs. Sato: from locked to paid or returned"
---
stateDiagram-v2
  direction LR
  state "Legend" as legend {
    lg0: Breaks ASignedClaimPaysOrCostsNothing
    lg1: Path to the ASignedClaimPaysOrCostsNothing bug
  }
  class lg0 breaks
  class lg1 bugPath
  state "At the same time" as all {
    state "Relief money" as r0 {
      s0: No credential
      s1: Credential issued, not accepted yet
      s2: Eligible, money still with the donor
      s3: Locked for Mrs. Sato
      s4: Paid to Mrs. Sato
      s5: Back with the donor
      [*] --> s0
      s0 --> s1: the city office issues the credential
      s1 --> s2: Mrs. Sato accepts it
      s2 --> s3: the donor locks the money
      s3 --> s4: the proxy claims for her [when Deadline is Ahead and Proxy's credential is Valid]
      s3 --> s4: someone with signal relays it [when Deadline is Ahead and Proxy's credential is Valid and Claim signed with no signal is Signed, waiting for signal]
      s3 --> s5: anyone sends it back (button or the every-minute job) [when Deadline is Passed]
    }
    --
    state "Deadline" as r1 {
      s6: Ahead
      s7: Passed
      [*] --> s6
      s6 --> s7: the deadline passes [when Relief money is one of Locked for Mrs. Sato, Paid to Mrs. Sato]
    }
    --
    state "Proxy's credential" as r2 {
      s8: Valid
      s9: Expired
      [*] --> s8
      s8 --> s9: a day passes without renewal
      s9 --> s8: the city office issues it again
    }
    --
    state "Claim signed with no signal" as r3 {
      s10: Not signed
      s11: Signed, waiting for signal
      s12: Relayed and paid
      s13: Relayed and refused (Ticket and fee gone)
      [*] --> s10
      s10 --> s11: the proxy signs a claim with no signal [when Relief money is Locked for Mrs. Sato and Deadline is Ahead]
      s11 --> s12: someone with signal relays it [when Relief money is Locked for Mrs. Sato and Deadline is Ahead and Proxy's credential is Valid]
      s11 --> s13: someone with signal relays it [when Relief money is one of Back with the donor, Paid to Mrs. Sato or Deadline is Passed or Proxy's credential is Expired]
    }
    --
    state "Claim code without a credential" as r4 {
      s14: Not tried
      s15: Tried, refused by the ledger
      [*] --> s14
      s14 --> s15: someone tries to claim with only the code [when Relief money is one of Back with the donor, Locked for Mrs. Sato, Paid to Mrs. Sato]
    }
  }
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s2 bugPath
  class s3 bugPath
  class s6 bugPath
  class s8 bugPath
  class s9 bugPath
  class s10 bugPath
  class s11 bugPath
  class s13 breaks
  class s13 bugPath
  class s14 bugPath
```

| 規則                                | 意味                                                   | 結果     |
| ----------------------------------- | ------------------------------------------------------ | -------- |
| `NoMoneyLockedWithoutTheCredential` | 資格を受理する前に、お金は預けられない                 | 成り立つ |
| `NoPayoutAfterTheDeadline`          | 期限を過ぎたら、誰にも払い出されない                   | 成り立つ |
| `NoPayoutWithoutACredential`        | 資格のない人には払い出されない                         | 成り立つ |
| `NoReturnBeforeTheDeadline`         | 期限より前に、寄付者へ戻されない                       | 成り立つ |
| `ASignedClaimPaysOrCostsNothing`    | 圏外で署名した請求は、届くか、何も失わないかのどちらか | 破れる   |

破れる経路 (最短 6 手): 資格を発行 → 受理 → 預ける → 代理人が圏外で署名 → 代理人の資格が失効 → 中継すると断られ、Ticket と手数料だけが消える。失効の代わりに、期限が過ぎても、先に別の経路で届いても、寄付者に戻っても、同じ状態に着きます。救援金そのものは失われません。

testnet で確かめた動き: 期限のあとに中継すると `tecNO_PERMISSION` で、Ticket は消え、手数料が引かれ、エスクローは預かったまま残りました。そのあとの返還は成功しました。資格の失効による経路は、1 日待つ必要があるので流していません。アプリは、期限の近い請求には署名させないことで、この場面を減らしています (`isClaimExpired`)。

モデルに入れていないもの: 寄付者 3 者それぞれの期限、同じ住民の 2 件目の給付 (予約の 2 分と、台帳の履歴の遅れ)、端末と台帳の時計のずれ、受け取りコードの間違い、複数の代理人、返還の取引を誰も送らない場合。

## 募金箱

募金箱 1 つが、開かれてから閉じられるまで。元にしたコードは `src/fate/server.ts` (`campaign.close`、`campaign.postUpdate`)、`src/campaign/close.ts`、`src/campaign/stats.ts` (`hasEnded`)、`pages/c/[id].tsx` です。

```mermaid
---
title: "One donation box: from opening to closing"
---
stateDiagram-v2
  direction LR
  state "At the same time" as all {
    state "Box" as r0 {
      s0: Not opened
      s1: Open
      s2: Closed, nothing since
      s3: Closed, money arrived since
      [*] --> s0
      s0 --> s1: the organizer opens the box
      s1 --> s2: the organizer closes the box [when The box's account is Empty]
      s2 --> s3: someone pays the address from another wallet
    }
    --
    state "Deadline" as r1 {
      s4: Ahead
      s5: Passed
      [*] --> s4
      s4 --> s5: the deadline passes [when Box is Open]
    }
    --
    state "The box's account" as r2 {
      s6: Empty
      s7: Holds money
      [*] --> s6
      s6 --> s7: a donor gives through the page [when Box is Open and Deadline is Ahead]
      s6 --> s7: someone pays the address from another wallet [when Box is not Not opened]
      s7 --> s6: the organizer pays out everything
    }
    --
    state "Spending" as r3 {
      s8: Nothing paid out
      s9: Paid out, not reported
      s10: Paid out and reported
      [*] --> s8
      s8 --> s9: the organizer pays out everything or the organizer pays out part of it [when Box is one of Closed, money arrived since, Open and The box's account is Holds money]
      s9 --> s10: the organizer posts a report citing the payout
    }
  }
```

| 規則                                   | 意味                                                     | 結果     |
| -------------------------------------- | -------------------------------------------------------- | -------- |
| `AReportCitesARealPayout`              | 使い道の報告が挙げる支払いは、箱からの本物の支払いである | 成り立つ |
| `NoGiftThroughThePageAfterClosing`     | 閉じた箱には、画面から寄付できない                       | 成り立つ |
| `NoGiftThroughThePageAfterTheDeadline` | 期限を過ぎたら、画面から寄付できない                     | 成り立つ |

箱を閉じられるのは口座が空のときだけ、という決まりはモデルの前提に入れています (`closeRefusal`)。

図の「Closed, money arrived since」は規則の破れではありません。箱は台帳のふつうの口座なので、アプリが閉じたと記録しても、期限を過ぎても、アドレスへ直接送られたお金は届きます。閉じた箱と期限を過ぎた箱のページは、画面からは寄付できないことと、直接送られたお金は届いて下に載ることを書いています。届いたお金は主催者の鍵で払い出せます。

確かめた動き: testnet で、空の口座に対して `closeRefusal` は「閉じてよい」と答え、そこへ別のウォレットから 3 XRP を払うと成功し、`closeRefusal` は `xrp` (お金がある) に変わりました。手元のサーバーで、サンプルの箱の期限を過去にすると、ページは寄付のフォームの代わりに「期限を過ぎました」のカードを出し、まとめて寄付の一覧 (`/give`) からも外れました。

モデルに入れていないもの: 備え募金 (エスクローで預かる種類。期限の扱いが別)、マッチング寄付 (閉じた箱と期限を過ぎた箱では欄ごと出さない)、RLUSD、千羽鶴と判子帳、主催者のアカウント削除、台帳の索引が追いつくまでの遅れ、期限をまたいで開いたままのタブ (読み直すまでフォームが残る)。

## 圏外払い

電波のないところでの支払い 1 件が、Ticket の確保から台帳に届くまで。元にしたコードは `src/xrpl/offline.ts` です。

```mermaid
---
title: "One payment with no signal: from the Ticket to the ledger"
---
stateDiagram-v2
  direction LR
  state "Legend" as legend {
    lg0: Breaks AnAcceptedPaymentIsPaid
    lg1: Path to the AnAcceptedPaymentIsPaid bug
  }
  class lg0 breaks
  class lg1 bugPath
  state "At the same time" as all {
    state "The payer's Ticket" as r0 {
      s0: None reserved
      s1: Ready
      s2: Used up
      [*] --> s0
      s0 --> s1: the payer reserves a Ticket while online
      s1 --> s2: the payment reaches the ledger [when QR for the shop is Shown and The shop is Accepted, waiting for the ledger]
      s1 --> s2: the other payment reaches the ledger first [when The payer's balance is Enough and QR for the shop is Shown and The shop is not Refused the QR and Same Ticket signed for someone else is Yes, not sent yet]
    }
    --
    state "The payer's balance" as r1 {
      s3: Enough
      s4: Too low
      [*] --> s3
      s3 --> s4: the payer spends the money elsewhere
    }
    --
    state "QR for the shop" as r2 {
      s5: Not signed
      s6: Shown, over the 20 XRP limit
      s7: Shown
      [*] --> s5
      s5 --> s6: a changed app signs a payment over the limit [when The payer's Ticket is Ready]
      s5 --> s7: the payer signs with no signal [when The payer's Ticket is Ready and The payer's balance is Enough]
    }
    --
    state "The shop" as r3 {
      s8: Has not scanned
      s9: Accepted, waiting for the ledger
      s10: Refused the QR
      s11: Paid
      s12: Not paid: the payer's balance was too low
      s13: Not paid: the Ticket was already used
      [*] --> s8
      s8 --> s10: the shop scans the QR [when The payer's Ticket is Ready and QR for the shop is Shown, over the 20 XRP limit and Same Ticket signed for someone else is No]
      s8 --> s9: the shop scans the QR [when The payer's Ticket is not None reserved and QR for the shop is Shown]
      s9 --> s11: the payment reaches the ledger [when The payer's Ticket is Ready and The payer's balance is Enough and Same Ticket signed for someone else is not Yes, and that payment went through]
      s9 --> s12: the payment reaches the ledger [when The payer's Ticket is Ready and The payer's balance is Too low and Same Ticket signed for someone else is not Yes, and that payment went through]
      s9 --> s13: the payment reaches the ledger [when The payer's Ticket is Used up and Same Ticket signed for someone else is Yes, and that payment went through]
    }
    --
    state "Same Ticket signed for someone else" as r4 {
      s14: No
      s15: Yes, not sent yet
      s16: Yes, and that payment went through
      [*] --> s14
      s14 --> s15: a changed app signs the same Ticket again [when The payer's Ticket is Ready and QR for the shop is Shown and The shop is one of Accepted, waiting for the ledger, Has not scanned]
      s15 --> s16: the other payment reaches the ledger first [when The payer's Ticket is Ready and The payer's balance is Enough and The shop is one of Accepted, waiting for the ledger, Has not scanned]
    }
  }
  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834
  class s0 bugPath
  class s1 bugPath
  class s2 bugPath
  class s3 bugPath
  class s4 bugPath
  class s5 bugPath
  class s7 bugPath
  class s8 bugPath
  class s9 bugPath
  class s12 breaks
  class s12 bugPath
  class s13 breaks
  class s14 bugPath
```

| 規則                            | 意味                                                   | 結果     |
| ------------------------------- | ------------------------------------------------------ | -------- |
| `NothingOverTheLimitIsAccepted` | 上限 (20 XRP) を超える支払いを、店の端末は受け付けない | 成り立つ |
| `ATicketPaysOnlyOnce`           | 1 枚の Ticket で払われるのは 1 回だけ                  | 成り立つ |
| `AnAcceptedPaymentIsPaid`       | 店の端末が受け付けた支払いは、必ず払われる             | 破れる   |

破れる経路は 2 つあり、図の赤い状態も 2 つです。

- 残高が足りなくなる (最短 5 手): Ticket を確保 → 圏外で署名 → 払う人が別のところでお金を使う → 店が QR を読む → 台帳に届くと `tecUNFUNDED_PAYMENT` で払われない。正規のアプリでも、払う人が別の端末やほかの取引で残高を減らせば起きます。
- 同じ Ticket をもう 1 回使う: 手を加えたアプリが、同じ Ticket で別の相手への支払いにも署名する → そちらが先に台帳に届く → 店の分は `tefNO_TICKET` で払われない。正規のアプリは、署名した Ticket をその場で使用済みにするので、こうなりません。

店の端末は圏外では署名と中身しか確かめられず、払う人の残高も Ticket の有無も見えません。受け付けた時点の表示は「台帳に届くまで保留」で、払われたと出るのは台帳で成立してからです。1 回 20 XRP の上限は、この危険の大きさを抑えるためのものです。二重払いの心配なしに大きな額を払う手段は、前払いのチャネルです (`src/xrpl/paychan.ts`)。ただし店がチャネルの閉鎖前に請求する限りです。

testnet で確かめた動き: アプリの `buildOfflinePayment` で作った 5 XRP の支払いを、店の側の `checkOfflinePayment` は 2 つの経路とも「受け付ける」と答え、台帳はそれぞれ `tecUNFUNDED_PAYMENT`、`tefNO_TICKET` で断り、店の残高は変わりませんでした。21 XRP の QR は `over_limit` で断られました。

モデルに入れていないもの: RLUSD と商品券 (MPT) の圏外払い、前払いのチャネル、払う人の端末が店より先に送る場合、同じ支払いを 2 台が同時に送ったときの表示 (2 分待ってから不成立と出す決まり)、受け取る口座がまだ台帳に無い場合。
