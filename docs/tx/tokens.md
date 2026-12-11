# 判子と商品券

NFT (XLS-20、XLS-46) と MPT (XLS-33) の取引の流れ。商品券の発行口座を募金箱と分ける理由は [architecture.md](../architecture.md#商品券と罹災証明)、発行口座のマルチシグの設計は [design-upgrades.md](../design-upgrades.md#6-mpt-商品券の発行口座のマルチシグ未実装)、共通の決まりは [transactions.md](../transactions.md)、図の読み方は [取引の流れ](../transactions.md#取引の流れ) にある。

## 判子 (募金箱ごとの DynamicNFT)

```mermaid
sequenceDiagram
  actor D as 寄付者
  participant A as アプリ (/hanko)
  participant S as サーバー (/api/hanko-nft)
  participant I as IPFS (Pinata)
  participant L as XRPL 台帳
  A->>L: 寄付者の account_tx と account_nfts を読む
  A->>A: 箱ごとの状態を集計 (arrived / held / released / returned / reported) し、状態タグ s を作る
  A->>S: POST { address, box } (署名は要らない)
  S->>L: 寄付者の履歴からこの箱の状態を数え直す (読めなければ 503、寄付も約束も無ければ 409 no_gifts)
  S->>I: メタデータの JSON を固定 (CID v1)
  S-->>A: ipfs://<CID> (固定できないときは AUTH_ORIGINS の先頭の origin の URL)
  alt この箱の判子 NFT がまだ無い
    D->>L: NFTokenMint (tfMutable、taxon HANKO_STAMP_TAXON、URI に ipfs://<CID>)
    Note over D,L: 手数料: 寄付者 / 準備金: 寄付者の NFTokenPage (最大 32 枚で 1 枠) が増えるとき 1 枠追加 (ページ内の全 NFT 焼却で解放)
  else 判子 NFT があり、状態タグ s が変わった
    D->>L: NFTokenModify (同じ NFTokenID の URI を新しい ipfs://<CID> へ更新)
    Note over D,L: 手数料: 寄付者 / 準備金: 増減なし (0 枠)
  end
  Note over A,I: 読み手はゲートウェイからメタデータを読み、箱と状態タグをその attributes から得る
```

コード: `src/xrpl/hankoNft.ts` (`mintHankoStampTx`、`modifyHankoStampTx`、`readHankoStampNfts`、`parseHankoStampUri`、`hankoStampMetadata`、`hankoStampUri`)、`src/hanko/hanko.ts`、`src/ui/HankoStamp.tsx`、`routes/api/hanko-nft.ts`、`src/lib/ipfs.ts` (`pinJsonToIpfs`)。

## 商品券 (MPT)

```mermaid
sequenceDiagram
  actor B as 募金箱
  actor O as 商品券発行口座 (主催者)
  actor H as 受け取る人
  actor M as 加盟店
  participant L as XRPL 台帳
  opt 専用の発行口座へ原資を移す
    B->>L: Payment XRP (Destination 発行口座、Memo voucher-fund に箱の id)
    Note over B,L: 手数料: 募金箱 / 準備金: 0 枠 (未開設なら基本準備金 1 XRP 以上)
  end
  O->>L: MPTokenIssuanceCreate (Flags 0x66、MaximumAmount = 枚数、メタデータに箱・期限・額面)
  Note over O,L: 原資が枚数 × 額面に足りなければ画面が作らせない / 手数料: 発行口座 / 準備金: MPTokenIssuance 1 枠を発行口座が保持 (破棄で解放)
  H->>L: MPTokenAuthorize (受け取る準備。加盟店 M も同じ)
  Note over H,L: 画面がこのボタンを出すのは、発行口座の ECO_UKETORI か ECO_SHOP を受け入れた口座だけ / 手数料: 保有者 (H・M) / 準備金: MPToken 1 枠を各保有者が保持 (残高 0 で tfMPTUnauthorize すると解放)
  O->>L: MPTokenAuthorize (Holder H。発行口座が出した受け入れ済みの ECO_UKETORI か ECO_SHOP を持つ口座だけ。M も同じ)
  O->>L: Payment 商品券 MPT (受け取る人 H へ。許していない口座へは tecNO_AUTH)
  H->>L: Payment 商品券 MPT (加盟店 M へ使う)
  opt 保有者の ECO_UKETORI か ECO_SHOP が期限切れか削除
    O->>L: MPTokenAuthorize (tfMPTUnauthorize、Holder。該当する保有者すべてを Batch INDEPENDENT で)
    Note over O,L: 残高があっても通る。取り下げた保有者は発行口座へも送れず、受け取れない (tecNO_AUTH)。Clawback は効く / 手数料: 発行口座 / 準備金: 0 枠
  end
  M->>M: /vouchers/redeem で払い戻しの Batch に署名し、QR かリンクで発行口座へ渡す
  O->>L: 発行口座と加盟店の account_info (どちらの次の Sequence も依頼が名指すままで、LastLedgerSequence を過ぎていない)
  Note over O,L: そうでなければ画面は何も送らず、加盟店に依頼の作り直しを求める
  O->>L: Batch ALL_OR_NOTHING (外側は加盟店の署名、BatchSigners に発行口座の署名)
  Note over O,L: 内側 1: 商品券 MPT 加盟店 → 発行口座 / 内側 2: XRP 枚数 × 額面 発行口座 → 加盟店 (Memo payout に内側 1 の hash)。両方通るか、どちらも通らない
  Note over O,L: 手数料: Batch の外側を加盟店が一括 / 準備金: 0 枠
  opt 使い切った保有者が準備金を戻す
    H->>L: MPTokenAuthorize (tfMPTUnauthorize、残高 0 のみ)
    Note over H,L: 手数料: 保有者 / 準備金: 保有者の MPToken 1 枠を解放
  end
  alt 期限切れの未使用分
    O->>L: mpt_holders (Clio): この発行の MPToken をすべて、全ページを 1 つの台帳で読む
    O->>L: MPTokenIssuanceSet (tfMPTLock、Holder なし、1 回) のあと、登録済みの加盟店を除く保有者から Clawback (8 件ずつ Batch INDEPENDENT)
    Note over O,L: 保有者どうしは払えなくなる (tecLOCKED)。発行口座への返却、加盟店の払い戻しの Batch、Clawback は通る / 手数料: 発行口座 / 準備金: 保有者側の MPToken 枠は残高 0 後の unauthorize 等で解放
  end
```

コード: `src/xrpl/voucher.ts` (`fundVoucherIssuerTx`、`issueVoucherTx`、`authorizeVoucherTx`、`readCanHold`、`allowHolderTx`、`withdrawHolderTx`、`endedHolders`、`unauthorizeVoucherTx`、`sendVoucherTx`、`redemptionBatchTx`、`readRedemptionRequest`、`readRedemptionCurrent`、`approveRedemption`、`readVoucherHolders`、`expiredClawbacks`、`lockVoucherTx`、`expiredReturnTxs`、`clawbackVoucherTx`、`isBoxVoucher`、`readBoxVouchers`、`readVoucherFundings`、`redeemMemo`)、`src/xrpl/keys.ts` (`signBatchSigner`)、`pages/vouchers.tsx`、`pages/vouchers/redeem.tsx`、`src/ui/VoucherOptIn.tsx`、`src/ui/organizer/FundVoucherIssuer.tsx`、`src/ui/organizer/OrganizerIssue.tsx`、`src/ui/organizer/OrganizerManage.tsx`、`src/ui/MyVouchers.tsx`、`src/campaign/ui/BoxVouchers.tsx`。

- 発行: `Flags` は `0x66` (`tfMPTCanLock`・`tfMPTRequireAuth`・`tfMPTCanTransfer`・`tfMPTCanClawback`)。`tfMPTCanEscrow` は立てない。メタデータの `ai` に箱の id (`box`)、期限 (`expires`)、額面 (`face`、`{ currency: 'XRP', value }`) を書き、`MaximumAmount` は発行する枚数。原資 (発行口座の XRP) が枚数 × 額面より少ないと、画面は作らせない。
- 保有者の許可: 受け取る人と加盟店は自分で `MPTokenAuthorize` を送り、発行口座が `Holder` を付けた `MPTokenAuthorize` で許す。発行口座は、自分が出して相手が受け入れた、期限内の `ECO_UKETORI` か `ECO_SHOP` を持つ口座だけを許す (`allowHolderTx`)。こうした発行では、受け取る準備のボタンは発行口座が許せる口座にだけ出す (`readCanHold`)。ほかの口座が準備金を払い、来ない許可を待つことはない。
- 資格が切れた保有者: 発行口座の管理画面は、まだ許している保有者のうち、`ECO_UKETORI` か `ECO_SHOP` が期限切れ・削除・未受け入れのものを並べ (`endedHolders`)、ボタン 1 つで全員の許可を取り下げる (`withdrawHolderTx`。ブラウザで発行口座自身のウォレットが署名する)。取り下げた保有者は残高を持ったまま、発行口座へも送れず受け取れない。発行口座はその残高を `Clawback` で戻せる。元に戻すには、資格を出し直して口座を許す。
- 払い戻し: 加盟店が外側に署名した `Batch` を発行口座が読み直し、`redemptionBatchTx` で同じ枚数と順番から組み直したものと内側が一致するときだけ `BatchSigners` を足して送る (`readRedemptionRequest`)。加盟店の依頼は加盟店の口座のマスターキーで署名する。レギュラーキーの署名はアプリが断る (`signerMatchesAccount`。圏外の支払いと x402 も同じ)。`BatchSigner` の署名は、XLS-56 が書く接頭辞・flags・内側の ID に加え、外側の口座・外側の Sequence・署名者の口座 ID も覆う。rippled 3.4.1 以降の `STTx::checkBatchSingleSign` がこの形で確かめる (`signBatchSigner`)。
- 払い戻しの依頼の古さ: 内側はそれぞれ自分の口座の Sequence を使うので、依頼は発行口座と加盟店の次の Sequence を名指す。どちらかが先に別の取引を送るか、依頼の `LastLedgerSequence` を過ぎると、Batch は通っても内側はどちらも適用されず、加盟店が手数料だけを払う (下のテストネット)。発行口座の画面は署名の前に両方の次の Sequence と今の台帳を読み (`readRedemptionCurrent`)、合わなければ何も送らず、加盟店に作り直しを求める。同じ発行口座の Sequence で署名された依頼が 2 つあれば、先に承認した 1 つだけが通る。
- 期限切れ: 発行口座は発行全体を `Holder` なしの `tfMPTLock` で 1 回凍結し (`lockVoucherTx`)、登録済みの加盟店 (発行口座の受け入れ済みで期限内の `ECO_SHOP`) を除く保有者の未使用分を `Clawback` する (`expiredClawbacks`、`expiredReturnTxs`)。加盟店の商品券は XRP で払い戻す分で、凍結後も払い戻せる。保有者は発行口座の支払いではなく台帳から読む。Clio の `mpt_holders` がこの発行の `MPToken` を最大 100 件ずつのページで返す (`readVoucherHolders`)。ほかの保有者から受け取っただけの保有者も、発行口座の履歴がどれだけ長くても見つかる。`mpt_holders` に答えるのは Clio だけで (xrpl.org の clio-methods/mpt_holders)、xrpld は `unknownCmd` を返し、画面はそのエラーを出す。
- 箱のつながり: メタデータの `box` がその箱を名指しし、かつ箱の口座自身が送った `voucher-fund` の Payment がその箱の id を書いて発行口座に払ったときだけ、箱のページ (`/c/<id>`) の「この箱の商品券」に出す (`isBoxVoucher`。別の箱を名指す券と箱の送金が無い券を出さないことは `src/xrpl/__tests__/voucher.test.ts` で確かめる)。カードは額面、残りの枚数、発行口座の使える XRP (残高から基本準備金と所有者準備金を引いた額) ÷ (`OutstandingAmount` × 額面) で額面どおり払える割合 (100% で止める、`payableShare`) を出す。探すのは箱の `account_tx` の最新 2000 件と、資金を移した最初の 3 つの発行口座までで、どちらかを超えると、古い商品券が抜けているかもしれないとカードに書く。
- 一部だけ読んだ履歴: `/vouchers` と発行の画面は、発行口座の最新 2000 件から `voucher-fund` の支払いを読む。ウォレットは期限後の箱への返却を、自分の最新 2000 件から読む。どれも、それより古い分を読んでいないときはそう書く。
- 画面: `/vouchers?issuer=…` は誰でも約款 (発行元の箱、額面、期限、加盟店) を読み、受け取る準備をする。`/vouchers` は発行口座で開くと、発行、受け手の許可、配布、払い戻しの承認、凍結と回収をする。`/vouchers/redeem` は加盟店が払い戻しの `Batch` に署名する。`/c/<id>` は上の「この箱の商品券」、`/wallet` は持っている券、期限、使える加盟店を出す。
- 額面の無い古い発行 (`Flags` `0x62`) も読める。払い戻しは発行口座が額を手で入れる。古い発行は許可制でなく (誰でも受け取る準備ができ、加盟店以外へも渡せる)、期限を台帳が強制せず、上限は原資と関係しない。MPT の flags は発行のあとで変えられない (DynamicMPT が testnet でも mainnet でも有効でない) ので、古い券は使い切るか期限まで置き、新しい券は新しい発行で出す。受け手は新しい発行にもう 1 度受け取る準備をする。

テストネットでの確認 (rippled 3.5.0-rc6、発行 ID `0004C018D959784BEBBE80F34FA811E140F7BC444CB0018A`):

| 確かめたこと                                   | 取引 hash                                                          | 結果                                                    |
| ---------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------------------- |
| Flags 0x66、MaximumAmount 10 で発行            | `F854819DDB825400A35C384AE39596A9A92583BC852D43D326E01F28CAEA224F` | tesSUCCESS                                              |
| 許していない口座へ送る (A)                     | `3A1F43045CE7073855F5BD62F9B6D8E3CD1C80B4418CD0D6491FB030664F1A54` | tecNO_AUTH                                              |
| 上限を超えて送る (B、11 > 10)                  | `15CFDA4EB6662FE6014C363E1CA828CE20737A4290AD38EAB791280BA1E4E51E` | tecPATH_PARTIAL                                         |
| 凍結 (D)                                       | `56636AE8470AA79C66B2F42762436526B45713076FDCB8518DDE314446AA0B81` | tesSUCCESS                                              |
| 凍結された保有者が加盟店へ払う                 | `17E411A531B5E1119D6F6B092A4887C4239C4128EC26A5E383A985CC87F1BF74` | tecLOCKED                                               |
| 凍結された保有者が発行口座へ返す               | `B410EEF01BF90B984B63BC3D1ACEBD310CBD9F0FEFACB7D7FA83E0F730B05C9F` | tesSUCCESS                                              |
| 払い戻しの Batch (C、ALL_OR_NOTHING、署名者 1) | `DF096F0351B802976DDA65758590B49520E2DA04BA916F27138DF8FE89F4EB66` | tesSUCCESS。加盟店の商品券 3 → 0、XRP +3 XRP − 50 drops |
| 内側: 商品券 3 枚 加盟店 → 発行口座            | `10825793D78DC9ACED992979818CC22C1325215FE26D9ED33C3F4ED47FFB2044` | tesSUCCESS (`ParentBatchID` は上の Batch)               |
| 内側: 3 XRP 発行口座 → 加盟店 (Memo payout)    | `41F5F81088CAE308F555D56B6AA80DDB0B265D6B445227D9577B5BAB16AD4101` | tesSUCCESS (`ParentBatchID` は上の Batch)               |
| 残りの回収                                     | `62D3B59DB9A259E49EA5D8D96BDB65E5E4C56B083136A5497BCC775B600D07ED` | tesSUCCESS。流通 0                                      |

発行全体の凍結、許可の取り下げ、古い払い戻しの依頼のテストネットでの確認 (rippled 3.5.0-rc6。凍結は発行 ID `0004D3A3528D2CC57B9E3D888E79CED5137CD961A7DB85D5`、取り下げは `0004D3AB528D2CC57B9E3D888E79CED5137CD961A7DB85D5`、古い依頼は `0004D433101DE334D13268E2B9706517604FCE23DBD0275F`):

| 確かめたこと                                              | 取引 hash                                                          | 結果                                                                          |
| --------------------------------------------------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| 保有者 A が保有者 B へ払う (B は発行口座から受け取らない) | `2CDE9C94DCF2ED8225001EFCFE3250768317C41AF3B45A65CB823D1351799B19` | tesSUCCESS                                                                    |
| 発行全体の凍結 (Holder なし)                              | `344970F21917226C1ABA9C079B1CA524568B18151EC98ADEAF0109280F861F61` | tesSUCCESS。発行の Flags 0x67                                                 |
| 凍結中に A が B へ払う                                    | `4C1A3806311178EFE7381F18FC2E78A0C832CEC0A53136DD6412193AAFA5B43E` | tecLOCKED                                                                     |
| 凍結中に B が発行口座へ返す                               | `D8DB2D07CD71927DDA7B265D38F2562DB3F0264AD4885EF9089DC7F331868486` | tesSUCCESS                                                                    |
| 凍結中の A の払い戻しの Batch                             | `B35BCA045537C683F76AFDF11A5A214D3F998AB09ED15AE65CFF475EA52702CD` | tesSUCCESS。内側 `3BB0005E…` と `01FE3E3E…` も tesSUCCESS                     |
| 凍結中の A から Clawback                                  | `728AFEF44D7BDA867AA8579C20249D01617DFC88FDBDB314D682AD94F53B9F3C` | tesSUCCESS                                                                    |
| 凍結中の B から Clawback (`mpt_holders` が B を返した)    | `242745B5E1C06151C525A3094E18F37F16BA0F3B0A4259F4DACF926B1F875C6C` | tesSUCCESS                                                                    |
| 3 枚持つ C の許可を発行口座が取り下げる                   | `7EC96283C15FDCD7F8D2D1FA57082F86B4C3B401D134CA87DF85B8CBE6A2E328` | tesSUCCESS。C の MPToken は Flags 0、残高 3                                   |
| 取り下げた C が保有者 D へ払う                            | `6F3490B8F5F5F6D01E4050D70096D0AD81DB81D152F53103FDA5F805C42FDE46` | tecNO_AUTH                                                                    |
| D が取り下げた C へ払う                                   | `4E54E45832F9A55524F0095DE6F1E1D34F7995E0025D27FDD4A5661FE656F972` | tecNO_AUTH                                                                    |
| 取り下げた C が発行口座へ返す                             | `E0495440AB3E0C9EF3478FA990242DFD264AA289747FC61AEA404CF6B1A13A82` | tecNO_AUTH                                                                    |
| 取り下げた C から Clawback                                | `64B4B0397A616347D52C49BC131B08C264B2B2B9AA916B1F021503BD1A68D69C` | tesSUCCESS                                                                    |
| 加盟店が依頼に署名したあと、発行口座が AccountSet を送る  | `3F085513900CA99C5037EF2ECA05DF341601A96881C63B776F431671BDAA4AD7` | tesSUCCESS。`readRedemptionCurrent` は古いと答える                            |
| その古い依頼をそのまま承認して送る                        | `2A01B59267B6B9D2EF33DA970E095B9989C6B5CE91B2F05AB358142453DD9662` | tesSUCCESS だが内側はどちらも台帳に無い。加盟店は 50 drops を払い、商品券は 3 |
| 加盟店が新しい Sequence で署名し直した依頼                | `6C86D0241DFDFA1560DAD3C206C4D018E5F6B26ED266114B82E3DBB69877BAA4` | tesSUCCESS。内側 `771837B9…` と `EF05F3E0…` も tesSUCCESS、商品券 3 → 2       |

期限切れの回収の判断は [architecture.md](../architecture.md#商品券と罹災証明) の図にある。

## 判子を IPFS に

### 一次資料

- `NFTokenMint` の `URI` は 256 バイトまでで、台帳は中身を確かめない。HTTP(S)、IPFS、data URL などを入れられる (xrpl.org NFTokenMint)。
- XLS-46: `tfMutable` で作った NFT は、発行者 (または発行者が許した口座) が `NFTokenModify` で `URI` を替えられる。判子は寄付者自身が発行者なので、替えられるのは寄付者だけ。
- XLS-24: メタデータは JSON (`schema`、`nftType`、`name`、`description`、`image`) で、例は `ipfs://`。xrpeco は `art.v0` の schema (`ART_V0_SCHEMA`) を使う。
- IPFS Trustless Gateway: CID で頼んだデータは、ゲートウェイを信じずに手元で中身を確かめられる。

### 固定 (`POST /api/hanko-nft`)

- 画面は判子を作る前か更新する前に `{ address, box }` を送り、受け取った `uri` で `NFTokenMint` か `NFTokenModify` に署名する。署名やログインは要らない。
- サーバーはその寄付者の台帳の履歴からこの箱の状態を数え直し、その中身だけを固定する。利用者が渡した中身も D1 の写しも固定しない。台帳が読めなければ 503 `ledger_unavailable`、その箱への寄付も約束も無ければ 409 `no_gifts`。
- 中身は XLS-24 の `art.v0` の JSON で、SVG の画像は `data:image/svg+xml` で中に入れる。`attributes` には、寄付者 (`Giver`)、箱の id (`Box ID`)、状態タグ (`State Tag`) と、状態を決めた台帳の範囲 (`Box Address`、数えた最後の ledger index `Last Ledger Index`、数えた寄付の hash を並べた SHA-256 `Gifts SHA-256`) を書く。誰でも台帳から数え直して照合できる。
- Pinata には CID v1 を頼む (`pinataOptions.cidVersion: 1`)。同じ中身は KV の SHA-256 の控えから同じ CID を返し、固定し直さない。
- 上限: 1 日 100 件 (`PINS_PER_DAY`)、アドレスごとに 1 日 20 件 (`PINS_PER_ADDRESS_PER_DAY`)、POST に `RATE_STRICT`。
- 固定できないとき (Pinata が未設定、上限、Pinata の失敗) は、要求の origin ではなく `AUTH_ORIGINS` の先頭の origin の URL (`<origin>/api/hanko-nft?address=…&box=…&s=…`) を返す。この URL の判子は、読まれるたびにサーバーが台帳と D1 の箱の行から描き直す。

### 読み手

- `parseHankoStampUri` と `readHankoStampNfts` (`src/xrpl/hankoNft.ts`) は、URI が `ipfs://` か、`AUTH_ORIGINS` のどれかのホスト (`siteHostsOf`、`src/xrpl/did.ts` と同じ) の URL のときだけ xrpeco の判子とみなす。
- `ipfs://` の判子は、ゲートウェイ (`PINATA_GATEWAY`) からメタデータを読み、その `attributes` から箱と状態タグを得る。メタデータの寄付者が NFT の `Issuer` と違えば判子とみなさない。
- CID が v1・raw・sha2-256 (`bafkrei…`) のときは、ゲートウェイの返したバイト列の SHA-256 を CID と比べ、一致したときだけ `contentVerified: true` にする。一致しなければ読めない判子に入れる。dag-pb や v0 の CID と URL の判子は確かめられないので `contentVerified: false`。
- Pinata は小さな JSON を raw の CIDv1 (`bafkrei…`) で返すので、アプリが固定した判子はこの確認を通る。テストネットで作った判子 (NFT `0010000089248E52CD181531EAEADB3C9385EA473301DC8AE1D85E21000507CF`) は、作ったときも更新したあとも `contentVerified: true` で読めた。
- 読めないもの (ゲートウェイの失敗、中身の不一致) は飛ばさず「読み込めない判子」として出し、読めないものがある間は新しい判子を作らせない。
- `stampAction` (`src/xrpl/hankoNft.ts`) は、メタデータの状態タグと、画面が台帳から作った今の状態タグを比べ、違えば更新を出す。読めない判子が 1 つでもあれば新しい判子は作らせない。
- 判子の帳面はブラウザからゲートウェイを読むので、CSP の `connect-src` に `https://gateway.pinata.cloud` を入れている (`middleware/00.secure-headers.ts`)。

台帳に出す取引は URL の判子と同じ (`NFTokenMint` と `NFTokenModify`、flags と taxon も同じ)。URL の URI を持つ判子は、持ち主が次に更新するとき `ipfs://` に替わる。

### 残る依存

- 固定は xrpeco の Pinata の口座に頼る。外れると読めなくなる。同じ JSON を固定し直せば読めるが、CID が一致するのは固定の設定 (CID の版、分け方) が同じときに限る (未確認)。
- 固定の前に箱を探すのと、URL の判子を描き直すのは D1 の `campaign` の行を読む。
