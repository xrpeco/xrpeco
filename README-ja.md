# xrpeco

[![CI](https://github.com/xrpeco/xrpeco/actions/workflows/ci.yml/badge.svg)](https://github.com/xrpeco/xrpeco/actions/workflows/ci.yml)

English: [README.md](README.md)

**安全に託し、台帳で確かめ、直接届ける。**

xrpeco は XRP Ledger 上の災害支援の Web アプリです。募金箱の残高、寄付、支出はどれも誰でも台帳で確かめられます。通信がない場所でも、支払いや安否報告に署名して QR コードで手渡せます。鍵は各利用者の端末（パスキー）に残り、サーバーが利用者のお金を持つことはありません。XRPL のテストネットで動いています。

**XRP Ledger を使う理由:** 期限付きの RLUSD エスクロー（XLS-85 の `TokenEscrow` と `CancelAfter`）なら、期限で支払いを止め、受け取られなかった分を預けた寄付者のもとへしか戻せないことを、当アプリのサーバーではなく台帳そのものが守ります。戻すのは期限後に誰でも送れる `EscrowCancel` です（訪問者が送らなければ当アプリの cron が送ります）。銀行振込やデータベースでは、これは運営者の約束にとどまります。

- 本番: <https://xrp.eco>（[API リファレンス](https://xrp.eco/api/docs)）
- 動画: [英語](docs/media/demo.en.mp4) / [日本語](docs/media/demo.ja.mp4)（このリポジトリ内）
- スライド: <https://slide.xrp.eco>（[日本語](https://slide.xrp.eco/ja/)、PDF: [en](https://slide.xrp.eco/pitch.pdf) / [ja](https://slide.xrp.eco/pitch-ja.pdf)）
- 試す: <https://xrp.eco/join> で、寄付から返還までを 4 段階でテストネット上で試せます。登録は要りません。[自分で動かす](#自分で動かす)方法も 3 つあり、どれもアカウントは不要です。
- 証拠: [すべての取引の流れを動画で](#すべての取引の流れを動画で)（22 本。それぞれ送った取引へのリンク付き）と、[/status](https://xrp.eco/status) にある署名付きの台帳監査（[報告](public/audit/report.json)。`vpx tools/audit.ts` で作り直せます）。

<img src="public/screenshot-wide.png" alt="日本語のxrpecoのホーム画面。災害支援も寄付も公開台帳で確かめられるという説明と、熊本県で絞り込んだ募金箱が見える" width="720">

## 審査の方へ

XRPL Hackathon at Blockchain Kaigi 2026 の Track 1（都市型地震）。XRPL のテストネットで動きます。

1. **デモ動画:** [docs/media/demo.ja.mp4](docs/media/demo.ja.mp4)（日本語）、[docs/media/demo.en.mp4](docs/media/demo.en.mp4)（英語）。4 つの層と、期限切れのエスクローが実際に返る様子（`EscrowCancel`）を映しています。
2. **一文の説明:** [hackathon.md §1](docs/hackathon.md#1-一文-xrpl-プリミティブ説明審査コア)。同じ内容を上の **XRP Ledger を使う理由** にも書いています。
3. **動かし方:** clone のあと `docker compose up --wait` を実行し、<http://localhost:5173/join> を開きます（[Docker で](#docker-で)）。Docker を使わないときは `vp install && vp run dev:setup && vp run dev`（[ソースから](#ソースから)）。どちらもアカウントや鍵は要りません。`RELIEF_DEMO_SEED` を設定しない限り `/relief` は読み取りだけです。
4. **前提条件:** [hackathon.md §3](docs/hackathon.md#3-前提条件assumptions)。
5. **脅威モデル:** [hackathon.md §4](docs/hackathon.md#4-脅威モデルthreat-modelと対策)と、下の[信頼と限界](#信頼と限界)。
6. **本番に要るもの:** [mainnet に移る前の作業](docs/problems.md#mainnet-に移る前の作業)、[`/relief` をデモから本番へ移す設計](docs/design-upgrades.md#4-デモ専用-relief-から本番アプリへの昇格設計)、[法令で決まっていないこと](docs/problems.md#法令で決まっていないこと)。
7. **層ごとの台帳と台帳の外の分担**（全体の表: [hackathon.md B-1](docs/hackathon.md#b-1-4-つの層)。機能ごと: [台帳上](#台帳上に実装済みxrpl-テストネット)と[台帳の外](#台帳の外に実装済み)）:

| 層                        | 台帳が強制すること                                                                                                                                                            | アプリが強制すること                                                                                                       |
| ------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| Verified eligibility      | XLS-70 の資格は誰でも読める。同じ口座と災害に 2 つ目を発行すると失敗する（`tecDUPLICATE`）                                                                                    | 法令のルール、模擬の住民 ID の照合、`EscrowCreate` の前の資格の確認                                                        |
| Programmable disbursement | 各 RLUSD エスクローの条件、期限、宛先。高齢・電波の弱い世帯では、`ECO_DAIRI` を持たない代理人は `tecNO_PERMISSION` で拒まれる（ほかの世帯は受け取りコードを持つ人なら送れる） | 金額（Verify で計算し直せる）                                                                                              |
| Layered donor flows       | 支援団体ごとに、自分の口座から、それぞれの期限とメモを持つエスクローを 1 つずつ作る                                                                                           | 支援団体ごとの条件（地域、被害の区分、世帯の上限）。国際救援基金の額は AI の深刻度の段階で決まる（[評価](docs/oracle.md)） |
| Expiry and reversion      | `CancelAfter` のあとは支払われない。`EscrowCancel` は誰でも送れ、お金は預けた支援団体へ戻る                                                                                   | なし。誰も送っていなければ cron が `EscrowCancel` を送る                                                                   |

8. **エージェント連携・都度払い対応:** 読み取り専用の `/mcp` は 23 ツール（`prepare_donation`・`simulate_tx`・`run_code`・`mcp.xrpledger.ai` 経由の XRPL ドキュメント検索など）を秘密鍵非保持で公開しています。`/api/call/ice` は `x402`（自前インプロセスの `ledgerFacilitator`）と `MPP`（D1 CAS による `xrpl` charge）の両方に対応し、Payment Channel session 検証と SQLite Durable Object（`PaymentChannelSession`）も単体テスト済みで備えています。被害オラクルの `UNAVAILABLE_SOURCES` 枠は将来の署名付き超局所気象データ（XRPL 都度払い）を差し込める設計です。

## なぜ作るのか

地震のあと、二つのことがうまくいかなくなります。寄付した人はお金の行き先が分からなくなり、助けを必要とする人は通信が使えないことがよくあります。残高と合計は XRP Ledger から読みます。一覧は、台帳から作り直す索引を使います。

スローガンの三つの柱は [ROADMAP-ja.md](ROADMAP-ja.md#スローガン) で説明しています。

### ウォレット、圏外の支払い、商品券

- パスキーのウォレット（`/wallet`）。ブラウザが端末の指紋や顔認証でウォレットを作ります。インストールも会員登録も要りません。鍵は署名のたびにパスキー（WebAuthn PRF）から導き出し、その署名の間だけメモリに置きます。端末にはパスキーで封をした鍵だけを保存し、生の鍵は保存も送信もしません。署名のたびにパスキーの確認を求めるので、その確認なしには何も署名されません。署名中の鍵はページのメモリにあるため、このサイトが配信するコードと同じ程度にしか信頼できません。端末を失った場合は、ウォレット作成時に表示されるバックアップの言葉でしか復元できません。
- 圏外の支払い（`/pay`、`/receive`）。オンラインのときに、支払う側が XRPL の Ticket を予約しておきます。通信がないときは、ウォレットが一つの Ticket を使って支払いに署名し、QR コードで表示します。受け取る側はその場で署名、宛先、金額を確かめ、先に通信できた端末が台帳へ送ります。Ticket は一度しか使えず、QR 一つの上限は 20 XRP（または 100 RLUSD / 100,000 MPT）です。同じ Ticket に二度署名された場合に受け取る側が失う額は、この上限までです。上限を超える金額には Payment Channel を使い、店がチャネルの閉鎖前に請求する限り二重払いは起きません（条件は [前払いチャネル](docs/tx/payments.md#前払いチャネル)）。
- 商品券（MPT、`/vouchers`）。募金箱とは別に、商品券専用の発行者口座を用意します。発行者口座には `voucher-fund` メモで資金を入れます。この口座が MPT の商品券を台帳で発行し、資格のある受け取り手（`ECO_UKETORI`）に渡します。店（`ECO_SHOP`）は 1 つの Batch で商品券を戻し、額面どおりの XRP を受け取ります。期限切れや不正に使われた商品券は、発行者が凍結してから回収（MPT の clawback）できます。各商品券には期限を XLS-89 のメタデータとして記録しますが、この期限は台帳では強制されません。新しい発行では、誰が商品券を持てるかを台帳が強制します。発行は認可制（`tfMPTRequireAuth`）で、発行者口座は自分が出した受け入れ済みの `ECO_UKETORI` か `ECO_SHOP` を持つ口座だけを認可します。認可制でない旧発行（`Flags` 0x62）はアプリだけが確かめます（[docs/security.md](docs/security.md)、[docs/tx/tokens.md](docs/tx/tokens.md)）。

## できること

**寄付する人**

- [中身が見える募金箱](https://xrp.eco) を開く（`/`、`/c/<id>`）。残高、取引の一覧、支出の報告、寄付ごとの印刷できる受領書（`/tx/<hash>`、税務上の領収書ではありません）を見られます。取引は台帳の CSV のほか、円に換算した freee 明細 CSV でも保存できます（[docs/architecture.md](docs/architecture.md#索引とブラウザの突き合わせ)）。
- 一度のパスキー確認で、最大 8 つの募金箱へ寄付できます（`/give`）。全部成功するか、全部失敗するかのどちらかです。寄付の使い道として、一般、被災者への給付金、支援団体への支援のいずれかを選べます。
- 手元にある資産（XRP、正式な RLUSD、ウォレット内のどのトークンでも）から寄付できます。募金箱は XRP か正式な RLUSD を受け取ります。別の資産で払う場合は、台帳の DEX と AMM のプールが不可分に換金します（署名前に `ripple_path_find` と `Paths`、`SendMax` を現在の +1% 以内に制限します。レートがそれ以上動いた場合は、何も送られません）。RLUSD と認められるのは、そのネットワークで Ripple が発行する正式な RLUSD の発行者だけです。
- 災害の前に備えて寄付する（`/c/<id>`）。お金はエスクローに置かれ、選んだ都道府県で震度 6 弱以上の地震が起きたときに解放されます。一年後には取り戻せます。
- 支援団体のマッチング寄付を付ける（救援募金箱の `/c/<id>`）。スポンサーは、この募金箱だけが受け取れる条件付きエスクローでマッチング分を預けます。一人の寄付者の寄付を合計して一単位（一回の寄付、または小さい寄付最大 12 回分）に達すると、エスクロー一つが解放されます。解放されなかった分は期限後にスポンサーへ戻ります。
- 記録を残す。1 XRP 以上の寄付 1 件ごとに、募金箱の千羽鶴に鶴が一羽折られ（自分の鶴は目立って表示されます）、判子帳（`/hanko`）では募金箱ごとに `tfTransferable` なしの動的 NFT（寄付者から渡された人は寄付者へ返すことしかできず、第三者へは渡らない）（`NFTokenMint` / `NFTokenModify`、XLS-46）を発行・更新でき、台帳上の状態（到着済・預かり中・箱へ送金済・返還済・報告済）を反映できます。支出の報告が台帳で確認できる支払いを挙げた募金箱は、箱自身のウォレット署名による依頼で xrpeco の検証アカウントから `ECO_SENBAZURU`（感謝の証明、千羽鶴）を受け取り、パスキーで受領します。これにより、あなたの判子帳にあるその募金箱の判子に報告済みの印が付きます。募金箱は願いが叶ったときに自分で `ECO_KIGAN` の資格を台帳に書きます。
- 毎月の寄付のお知らせを受け取れます（Web Push）。通知は寄付のかごを開くだけです。寄付は、利用者が一つずつ自分で署名します。

**運営する人**

- 募金箱を開き（`/new`）、署名付きの支出報告を公開し、募金箱の口座とご自身のドメインを双方向にリンクします（`/.well-known/xrp-ledger.toml`）。
- 被災者や加盟店に商品券（MPT）と資格を発行し、職員や家族が鍵を渡さずに代わりに送金できるようにします。
- 期間限定の救援基金（`/relief`）を試せます。これは救援の職員がサーバーのテストネット鍵を使って進める固定のシナリオです。このシナリオでは、災害救助法と被災者生活再建支援法の政令による資格の判定、支援法の額の RLUSD `TokenEscrow` による給付（半分は国、半分は都道府県の基金。法律の対象外の世帯には、一人の寄付者が公表した基準に従って、法律では支給されない支援を加えます）、期限後に使われなかったお金の各寄付者への返還ができます。検証ボタンは各給付を法令から再計算します（[ルール](docs/architecture.md#給付の法令ルール)）。

**被災地にいる人**

- 通信がなくても支払いや受け取りができます（`/pay`、`/receive`）。オンラインのうちに Ticket を予約し、オフラインで署名します。XRP、RLUSD、または認可された MPT の商品券を QR コードで渡せます（一回あたり 20 XRP / 100 RLUSD / 100,000 MPT まで）。大きい金額は Payment Channel で扱え、店がチャネルの閉鎖前に請求する限り二重払いは起きません（条件は [前払いチャネル](docs/tx/payments.md#前払いチャネル)）。
- 自分の無事を報告したり、他の人の代わりに報告したりできます（`/anpi`、`/proxy`）。連絡先の報告を読むこともできます（`/contacts`）。
- 公式の注意報、地震の情報、避難所の地図を読めます（`/news`、`/disaster`、`/map`）。署名付きの掲示板（`/board`）に書き込み、端末同士で映像や音声の通話もできます（`/call`）。

**みんな**

- 募金箱、注意報、避難所、取引について AI チャットに聞けます（`/agent`）。受領書のページではその取引の説明（`explain_tx`）もしてくれます。チャットは署名のない支払いを準備するだけで、署名は利用者が行います。
- 自分のエージェントから、MCP（`/mcp`）または HTTP API（`/api/docs`、`/llms.txt`）で同じ機能を使えます。
- PWA としてインストールできます。道具のページは、日本語、英語、簡体字中国語、韓国語、ベトナム語で、オフラインでも開けます。

## XRP Ledger の使い方

xrpeco が送るすべての取引には `SourceTag`（`0x45434F`）が付きます。構造化された文脈を持つ取引には JSON のメモを一つ（`xrp.eco/<kind>/v1`）付けます。これにより、アプリのデータベースがなくても、台帳だけで取引の意味を読めます。

| 必要なこと                 | XRPL の機能                                                                                                                                                        |
| -------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 目的を決めた寄付           | `DestinationTag`、`InvoiceID`、`gift/v1` メモ付きの `Payment`                                                                                                      |
| 複数の募金箱へ、全部か無か | `Batch`                                                                                                                                                            |
| 災害の前の寄付             | 条件と `CancelAfter` を持つ `Escrow`                                                                                                                               |
| 期限のある救援基金         | RLUSD の `TokenEscrow`（XLS-85）、`EscrowCancel`、災害ごとの `Credentials`（`ECO_RISAI_<event>`、`ECO_DAIRI`、XLS-70）、検証と `tools/audit.ts` が確かめる証明メモ |
| 圏外の支払い               | `Ticket` と事前署名した支払い                                                                                                                                      |
| 商品券と証明               | MPT（期限の `Clawback` 付き）、`Credentials`（`ECO_SENBAZURU`、`ECO_KIGAN`）、`DepositPreauth`                                                                     |
| マッチング寄付             | 一つの募金箱へ向けた多数の小さな条件付き `Escrow`。`EscrowFinish` で解放                                                                                           |
| 募金箱ごとの判子           | 動的 NFT（XLS-46、`tfMutable`）と `NFTokenModify`（募金箱ごとに、寄付者が `tfTransferable` なしで発行する判子を 1 枚ずつ）                                         |
| 誰かの代わりに送る         | `DelegateSet`                                                                                                                                                      |
| 運営者の身元               | `DID`、`xrp-ledger.toml`                                                                                                                                           |
| 署名の前の確認             | `simulate`                                                                                                                                                         |

各取引の意味をフィールドごとに読むには、[docs/transactions.md](docs/transactions.md) を見てください。

判子の名前は、台帳自身の昔の言葉から借りています。XRP Ledger の最初期のコードは、ノードの身元を hanko（判子）と呼んでいました。`class Hanko` はノードの公開鍵を包むクラスで（[rippled `e9ae645e`](https://github.com/XRPLF/rippled/commit/e9ae645e3b94c6ebeec36e4f8f83aaf519ea7e12)、2011 年）、2012 年に公開鍵そのものへ置き換えられました（[`af800ffe`](https://github.com/XRPLF/rippled/commit/af800ffe14d3e9c010d5974670ffa28150542b54)）。今の rippled に hanko はありません。xrpeco では、寄付者自身の印として使います。

### すべての取引の流れを動画で

どの動画も、`tools/demo/tx-videos.ts` で XRPL のテストネット上に撮り、`tools/demo/tx-gifs.ts` でこの一覧にしました。動画からリンクしているテストネットの取引は合わせて 63 件です。対象は手元で動かしたアプリのコピーです。パスキーのウォレットがアプリで操作し、受け取る側の画面に届く様子を映し、各取引はテストネットのエクスプローラーのページで終わります。そのページを映す前に、取引が期待どおりの結果で確定したことを、スクリプトが台帳で確かめています。流れを開くと動画が再生され、その下のリンクから各取引を開けます。テストネットはリセットされることがあり、そのときはリンクが切れますが、動画は残ります。

<!-- tx-gifs:start -->

#### ギフト

<details>
<summary><b>faucet のあと、募金箱へ XRP を寄付</b>: <code>Payment</code> ×2 (50 秒)</summary>

![faucet のあと、募金箱へ XRP を寄付](docs/media/tx/donate-xrp.gif)

取引: [`Payment`](https://testnet.xrpl.org/transactions/B729628D21A4518E947201EA8C20E9C4B574002F2C0C3BD0AE7A38F60D580A1F)、[`Payment`](https://testnet.xrpl.org/transactions/AD567D3A50219B586EC2F21745B5EEC4D123F004C9F13D0B4060E24CCEFDC797)

</details>

<details>
<summary><b>2 つの箱へまとめて寄付</b>: <code>Batch</code>、<code>Payment</code> ×2 (41 秒)</summary>

![2 つの箱へまとめて寄付](docs/media/tx/give-batch.gif)

取引: [`Batch`](https://testnet.xrpl.org/transactions/E13F68D4FD6FA937E19220D94696252BB85E77987D4A9D0C5B0D970546F988C2)、[`Payment`](https://testnet.xrpl.org/transactions/1CEC1C8A9CB3E40854D005572D0528DC986BAC753ECF975C8EC788B0D6BDA3D9)、[`Payment`](https://testnet.xrpl.org/transactions/C3F64CD8ED08454A2C5C4FC7E7AFE3B812A348674292E056BC37EDC7A2DA8263)

</details>

<details>
<summary><b>判子 NFT を受け取り、更新</b>: <code>Payment</code>、<code>NFTokenMint</code>、<code>Payment</code>、<code>NFTokenModify</code> (89 秒)</summary>

![判子 NFT を受け取り、更新](docs/media/tx/hanko.gif)

取引: [`Payment`](https://testnet.xrpl.org/transactions/B376EC5950DFB405962D0748F4C21FBC2552F2A48F4316428DD3191EBC966747)、[`NFTokenMint`](https://testnet.xrpl.org/transactions/69B050B7DEAEA5536A4CDE4F61E7CC8695CE15DDDDF6345319B6F095C56913C9)、[`Payment`](https://testnet.xrpl.org/transactions/C82C140B81ECDE506D7AB2CC362DF7A3007B0DF982672766A3E0F4030D05B6EE)、[`NFTokenModify`](https://testnet.xrpl.org/transactions/BF9857EA22F06DC78B445DD3898B190FD1028D513CD4A79BCA60998EFC060B86)

</details>

#### 備えとスポンサー

<details>
<summary><b>備え募金を預ける</b>: <code>EscrowCreate</code> (22 秒)</summary>

![備え募金を預ける](docs/media/tx/sonae-pledge.gif)

取引: [`EscrowCreate`](https://testnet.xrpl.org/transactions/5236440433F98EB0D1BF60711024F890AF4F05FA276AE64F922A974FCEA24748)

</details>

<details>
<summary><b>備え募金の解放と回収 (testnet の訓練)</b>: <code>Batch</code>、<code>EscrowFinish</code> ×2 (50 秒)</summary>

![備え募金の解放と回収 (testnet の訓練)](docs/media/tx/sonae-release.gif)

取引: [`Batch`](https://testnet.xrpl.org/transactions/4AFAC7D4F142732154FD6E03B7E0EC5884736A5FD02671D79DD4310BB3B52D6A)、[`EscrowFinish`](https://testnet.xrpl.org/transactions/63ABBF94E83CFE61F017117BB643CFD49CE2C0E5FAC60C551BEE561EE8DF06BA)、[`EscrowFinish`](https://testnet.xrpl.org/transactions/D5DEF6A42C2A3585659B55BBD6F7EBC6544D3627D223D93FAA907F8B68C91454)

</details>

<details>
<summary><b>マッチング寄付: 口を預け、最も古い 1 口を解放</b>: <code>Batch</code>、<code>EscrowCreate</code> ×2、<code>Payment</code>、<code>EscrowFinish</code> (59 秒)</summary>

![マッチング寄付: 口を預け、最も古い 1 口を解放](docs/media/tx/match.gif)

取引: [`Batch`](https://testnet.xrpl.org/transactions/F5866048CB80A6A5C6A50C6F9BB2B89F4E78A7D1A3E7555ED0222F57E5103C65)、[`EscrowCreate`](https://testnet.xrpl.org/transactions/DCE7153D502B8958D8778700B4D408B314A753B89FDEE5239A0487F33C39ACA4)、[`EscrowCreate`](https://testnet.xrpl.org/transactions/66297A391912DCC691E1686918E589BAEE85449ABD599A39DD0C3EBDB0745E0E)、[`Payment`](https://testnet.xrpl.org/transactions/854D1E8FD493812BF15A1324369717A33DD40B70FDAE3F82D665D1003DB39CC8)、[`EscrowFinish`](https://testnet.xrpl.org/transactions/9A773FB7584EE0D5AD7C82A69710432FBA8776AD0F5968B3B69B4D51DC695E58)

</details>

#### 募金箱の主催者

<details>
<summary><b>箱のドメインと DID</b>: <code>AccountSet</code>、<code>DIDSet</code> (41 秒)</summary>

![箱のドメインと DID](docs/media/tx/box-domain-did.gif)

取引: [`AccountSet`](https://testnet.xrpl.org/transactions/3FFF0E291CCB272C46FD4DB10B7AEA86290F1C9CD8272B79FEF77E838FEFD205)、[`DIDSet`](https://testnet.xrpl.org/transactions/257B72A4FE696393A36CD2342E19776A797370492D04673BB0B3D0C659C20887)

</details>

<details>
<summary><b>箱で RLUSD を受け取れるようにする</b>: <code>TrustSet</code> (37 秒)</summary>

![箱で RLUSD を受け取れるようにする](docs/media/tx/box-rlusd.gif)

取引: [`TrustSet`](https://testnet.xrpl.org/transactions/5E376ED7A1961379BE1E7FD365DCD329B10FD96B6F4D251823E9F53A995FE2AE)

</details>

<details>
<summary><b>スタッフに送金を任せ、取り消す</b>: <code>DelegateSet</code>、<code>Payment</code>、<code>DelegateSet</code> (70 秒)</summary>

![スタッフに送金を任せ、取り消す](docs/media/tx/delegate.gif)

取引: [`DelegateSet`](https://testnet.xrpl.org/transactions/AD12F79BA20C7D79CB5FA6E13837BE881CF42E7022EB206B72B0B9CD0D91337D)、[`Payment`](https://testnet.xrpl.org/transactions/4FC61A8312F1A50E8C6BA90BB65B7775A6B1D471763B89B8479D76C8FCE8A67F)、[`DelegateSet`](https://testnet.xrpl.org/transactions/81FEA75107CEB85E8147FF1C26F3D757797326A7E763CA6922812F72219B9E75)

</details>

<details>
<summary><b>支払い、使い道の報告、お礼の鶴</b>: <code>Payment</code>、<code>CredentialCreate</code>、<code>CredentialAccept</code> (91 秒)</summary>

![支払い、使い道の報告、お礼の鶴](docs/media/tx/payout-crane.gif)

取引: [`Payment`](https://testnet.xrpl.org/transactions/57401401D08465ADA8E132D51B3BD6A0F00054EB01E3D62B5A667379647BC0AD)、[`CredentialCreate`](https://testnet.xrpl.org/transactions/F5678E73A052C66EE2917B918EE9A1B13697F8AA70D8903443E0BB65AEFF8D9E)、[`CredentialAccept`](https://testnet.xrpl.org/transactions/B77A4E0D476630204B07B3461E7DE33E2BEDA98B4A8D97494326E3EE14810624)

</details>

#### 商品券

<details>
<summary><b>受取人と加盟店の資格</b>: <code>CredentialCreate</code> ×2、<code>CredentialAccept</code> ×2 (55 秒)</summary>

![受取人と加盟店の資格](docs/media/tx/voucher-credentials.gif)

取引: [`CredentialCreate`](https://testnet.xrpl.org/transactions/CCB93BA024AD9E3DE81F85E4BCC5B868A00B927EAB3752D58F96DC8CF4F6D7B0)、[`CredentialCreate`](https://testnet.xrpl.org/transactions/F8D9A6963ACF4B702F1FC2DA9655734B2D187F4673CEDDB08DD9D28108F2A8B8)、[`CredentialAccept`](https://testnet.xrpl.org/transactions/832730CF4B05BCAAA0513E746E0B7BDB7997649BCA0FB9D60EE957781E5D98DF)、[`CredentialAccept`](https://testnet.xrpl.org/transactions/69CE742C80198499C7D5EDE75C5B6D9E55AED4D3FA7154BBF4ED22714A8FCE31)

</details>

<details>
<summary><b>MPT の商品券: 額面つきで発行し、保有者を許可して配る</b>: <code>Payment</code>、<code>MPTokenIssuanceCreate</code>、<code>MPTokenAuthorize</code> ×2、<code>Payment</code> (77 秒)</summary>

![MPT の商品券: 額面つきで発行し、保有者を許可して配る](docs/media/tx/voucher-mpt.gif)

取引: [`Payment`](https://testnet.xrpl.org/transactions/0C8F6A4809B6E4E11873BFD75F26F53EB7CDA243A64E8DBB760F869E3D641FAA)、[`MPTokenIssuanceCreate`](https://testnet.xrpl.org/transactions/F7B4CD3F2E8BDF451A86F73B7E5FE059DA3F4793EE775D425836AADEA4E80CA0)、[`MPTokenAuthorize`](https://testnet.xrpl.org/transactions/D82F2F07A6CA8164B151928F68D585FA1E0A9E65EE98737FA9EE037D1554B85F)、[`MPTokenAuthorize`](https://testnet.xrpl.org/transactions/A06E41014A19999B36F806FFF46C2E68F000E42B5F11B8F69AEF0B1B46D9DE89)、[`Payment`](https://testnet.xrpl.org/transactions/91AA07584D42B09645E3CF8F3FD46ABF30F13C3C0FDA701B9073BF227496B4B8)

</details>

<details>
<summary><b>MPT の商品券: 店で使い、1 つの Batch で XRP に換え、回収する</b>: <code>Payment</code>、<code>Batch</code>、<code>Payment</code> ×2、<code>Clawback</code> (63 秒)</summary>

![MPT の商品券: 店で使い、1 つの Batch で XRP に換え、回収する](docs/media/tx/voucher-redeem.gif)

取引: [`Payment`](https://testnet.xrpl.org/transactions/FB1CCB3E8FBB3561135B93FBE91CAA8447ED96364FA84ED18A80BBB8670CDDC1)、[`Batch`](https://testnet.xrpl.org/transactions/FE659FD709A214469AD3C8CAC091250EAD41B5FDA69B872BF78FC7A0917E8282)、[`Payment`](https://testnet.xrpl.org/transactions/3B6289584AD83EA0DE6D8B822B94AEFAAF91014354829EAFF3CEFDFE19E3E1ED)、[`Payment`](https://testnet.xrpl.org/transactions/7E0547BA9B6EA188499F2031E3ADF0A3B624330B9335FAA967F021825F96918C)、[`Clawback`](https://testnet.xrpl.org/transactions/D26A247D2D7F30A266547D7055A24E000A8652277FC1D54B16BBC125F4D6726C)

</details>

#### 圏外

<details>
<summary><b>Ticket で払い、店が中継</b>: <code>TicketCreate</code>、<code>Payment</code>、<code>AccountSet</code> (93 秒)</summary>

![Ticket で払い、店が中継](docs/media/tx/offline-pay.gif)

取引: [`TicketCreate`](https://testnet.xrpl.org/transactions/DC4D115061B74D9C764002D837EEF6B181D52C3898CCC10A3318AA6BD439C920)、[`Payment`](https://testnet.xrpl.org/transactions/BA414D8F85F01113C71801A0A2B28EBCC66EA9668B1C712115191C7B4E6F3047)、[`AccountSet`](https://testnet.xrpl.org/transactions/AC9678B56A34E9DAE3E0EC2CFE5999FE1DB94CC40B9CB252533F5926FCC0EC37)

</details>

<details>
<summary><b>前払いチャネル</b>: <code>PaymentChannelCreate</code>、<code>PaymentChannelClaim</code> ×2 (101 秒)</summary>

![前払いチャネル](docs/media/tx/channel.gif)

取引: [`PaymentChannelCreate`](https://testnet.xrpl.org/transactions/835BCF9C6CD206C077F645E6688EB1184A702AB4CB0BA8E3A36E193466BC3830)、[`PaymentChannelClaim`](https://testnet.xrpl.org/transactions/76B8054D5E20BCA5A3FFEC4A2C98D10082AB69A409FC48FAAEF33B8DC162434E)、[`PaymentChannelClaim`](https://testnet.xrpl.org/transactions/D4D8B70FA0D7D7C8191F2806EA08ACFAC171D811A0C5DFE2DCE722FAEC9E77BB)

</details>

<details>
<summary><b>紙の商品券</b>: <code>EscrowCreate</code>、<code>EscrowFinish</code> (58 秒)</summary>

![紙の商品券](docs/media/tx/proxy-voucher.gif)

取引: [`EscrowCreate`](https://testnet.xrpl.org/transactions/DCFF12506FE7EAF1884C3677FAFE4D58F3A15069B01B76C34D0D3680F078E48A)、[`EscrowFinish`](https://testnet.xrpl.org/transactions/BC0C8A760A44DB62F6373FC2EA749C2AAAA13536674888D4B5BAFE9C2170CF92)

</details>

#### 災害救援金

<details>
<summary><b>住所の確認</b>: <code>CredentialDelete</code>、<code>CredentialCreate</code>、<code>CredentialAccept</code> (30 秒)</summary>

![住所の確認](docs/media/tx/residence.gif)

取引: [`CredentialDelete`](https://testnet.xrpl.org/transactions/A1BEA3697BCC5ACBE6EFBC7DFAE4ABEC6FE2E77A5D9F74CE5DC5E60D02689D45)、[`CredentialCreate`](https://testnet.xrpl.org/transactions/81138CCC3F19B19B5FA6ED39B0BB5FD3F0083C239593F8DE1AE5D331A8225354)、[`CredentialAccept`](https://testnet.xrpl.org/transactions/6C6E1397AAF6802818C7875BFE6FEDA88D040C878822EC882EC6C242CDD3C88B)

</details>

<details>
<summary><b>受給資格の発行 (3 鍵のうち 2 鍵)</b>: <code>CredentialCreate</code>、<code>CredentialAccept</code> (35 秒)</summary>

![受給資格の発行 (3 鍵のうち 2 鍵)](docs/media/tx/relief-credential.gif)

取引: [`CredentialCreate`](https://testnet.xrpl.org/transactions/C1BF596718ED77C1C6F7E3C82F27E194141E7B856AB8B6DF9602880DEEF5BC52)、[`CredentialAccept`](https://testnet.xrpl.org/transactions/CB9DD9F62FA785659CCF03EC793467F984CB79F1C593C89F078EFB6CBE3F3F18)

</details>

<details>
<summary><b>層ごとの RLUSD エスクロー</b>: <code>EscrowCreate</code> ×2 (26 秒)</summary>

![層ごとの RLUSD エスクロー](docs/media/tx/relief-escrow.gif)

取引: [`EscrowCreate`](https://testnet.xrpl.org/transactions/97366525AA6C0B5A5C540FCB315524A4290DD1245FC80A1BA7C310E6E7569E88)、[`EscrowCreate`](https://testnet.xrpl.org/transactions/28476EFA6783F6CAF40E37A936624F981C10316CCB346ADA4A33B2F15006E9C5)

</details>

<details>
<summary><b>資格のない請求の拒否と代理人の受け取り</b>: <code>EscrowFinish</code> ×2 (31 秒)</summary>

![資格のない請求の拒否と代理人の受け取り](docs/media/tx/relief-refusal-claim.gif)

取引: [`EscrowFinish`](https://testnet.xrpl.org/transactions/8B9E0D0DCE890C18F723B3A58E3A028D19351108B42FE5FE2CE5A4C5628923E4) (tecNO_PERMISSION)、[`EscrowFinish`](https://testnet.xrpl.org/transactions/3BE4D1A9342DE8DF971D3C3AED3020EF68876B549E3FE28A013D2BFCEAB3D0CC)

</details>

<details>
<summary><b>期限切れのエスクローが支援団体へ戻る</b>: <code>EscrowCancel</code> (16 秒)</summary>

![期限切れのエスクローが支援団体へ戻る](docs/media/tx/relief-return.gif)

取引: [`EscrowCancel`](https://testnet.xrpl.org/transactions/717179D4A3B82FE9B192DB7FA2AB520254BF5AE6B589C0ACBD37122889943F99)

</details>

<details>
<summary><b>Ticket を使った圏外の受け取り</b>: <code>CredentialCreate</code>、<code>CredentialAccept</code>、<code>TicketCreate</code>、<code>EscrowFinish</code> (65 秒)（この録画には中継の画面が入っていません）</summary>

![Ticket を使った圏外の受け取り](docs/media/tx/relief-offline-claim.gif)

取引: [`CredentialCreate`](https://testnet.xrpl.org/transactions/59BB5DD9190FCEE974948A44B643189042E31A97805F5A15AC5482E3E494B604)、[`CredentialAccept`](https://testnet.xrpl.org/transactions/AA2B402953096B8FD84B7A4948AA6DC690A60322E28208CB87485B006536EAEB)、[`TicketCreate`](https://testnet.xrpl.org/transactions/8CE1C5E7AF35CB98ABBDA72670DCA9955C017473DBF08C04A33F241A6FAC8F52)、[`EscrowFinish`](https://testnet.xrpl.org/transactions/D9C75312260BAB7A2B8E9B9FEFC7CE1F1326D8F87C737B37A9FBBA0500A0F90F)

</details>
<!-- tx-gifs:end -->

撮っていないもの: 返金ボーナス（`CheckCreate`、`CheckCash`）は、箱の締切までに備え募金をした寄付者が要りますが、デモの箱にはいません。掲載団体への寄付（`/directory`）は mainnet でだけ送ります。募金箱の満願の記録（`ECO_KIGAN`）には、1,000 件の寄付が要ります。

## 進捗とロードマップ

xrpeco は testnet の MVP です。以下の機能はすべて XRPL のテストネットで動いており、ネイティブ取引は 26 種類です（フィールドの仕様は [docs/transactions.md](docs/transactions.md)）。取引の流れごとの動画は[上](#すべての取引の流れを動画で)にあります。

### 台帳上に実装済み（XRPL テストネット）

- `PREIMAGE-SHA-256` の条件付きの RLUSD `TokenEscrow`（XLS-85）。国、都道府県の基金、国際支援基金がそれぞれ自分の口座から、自分の `CancelAfter` の期限で預けます。
- `CancelAfter` の後の `EscrowCancel`。`crons/relief.ts` が、使われなかったお金を出どころの基金へ戻します。
- 地震で発動する備えの寄付（`crons/_quake.ts`）。選んだ都道府県で震度 6 弱以上が起きると、XRP か RLUSD のエスクローが解放されます。寄付者は一年後に取り戻せます。
- スポンサーのマッチング用エスクロー。`match` メモ一つにつき、寄付のハッシュを最大 12 件まで付けられます。解放されなかった分はスポンサーへ戻ります。
- 資格（XLS-70）: `ECO_RISAI_<event>`、`ECO_DAIRI`、`ECO_JUMIN`、`ECO_SENBAZURU`、`ECO_KIGAN`、`ECO_UKETORI`、`ECO_SHOP`、`ECO_KAIHO`。
- 高齢・電波の弱い世帯の `asfDepositAuth` と `DepositPreauth`。認定されていない送り主は台帳上で `tecNO_PERMISSION` により失敗します。自分への受け取りと `ECO_DAIRI` の代理は許可されます。ほかの世帯では受け取りコードを持つ人なら誰でも `EscrowFinish` を送れますが、お金は世帯にしか入りません。
- `DIDSet` と `AccountSet` の `Domain`、`/.well-known/xrp-ledger.toml`。運営者と募金箱の検証に使います。資格の発行者は DID（`assertionMethod`、`alsoKnownAs`、`LinkedDomains`）を持ち、`/did/<address>` で解決できます。資格の種類ごとに VC 文書があります。
- 2-of-3 のマルチシグ（`SignerListSet`、`asfDisableMaster`）。テストネットの模擬自治体の発行者に適用済みで、マスターキーは無効です（`tools/demo/relief-accounts.ts --multisig --apply`）。三つの署名鍵はどれもデモの一つのシードから来るので、サーバーが全部持っています。
- 募金箱とは別の専用発行者口座による MPT 商品券（`/vouchers`）。`ECO_UKETORI` と `ECO_SHOP`、保有者の許可制（`tfMPTRequireAuth`）、額面と上限、店での換金を 1 つの `Batch` で、期限の凍結と `Clawback`、発行口座から箱へのつながり。
- 動的 NFT（`tfMutable` 付きの `NFTokenMint`、`NFTokenModify`）。台帳の状態変化に合わせて更新する募金箱ごとの判子（`/hanko`）。状態ごとに `ipfs://` の URI へ固定します。
- 救援の給付の受領証（`tfMutable` 付きの `NFTokenMint`、`NFTokenModify`）。`/relief` の給付を預けた寄付元の基金が、給付ごとに受領証の NFT を発行して自分で持ち、受け取られるか返還されると URI を `EscrowFinish` か `EscrowCancel` のハッシュで書き換えます。状態はすべて台帳から作り、`/api/relief-receipts` で読めます（[詳細](docs/tx/escrow.md#災害救援金-受領証-dynamicnft)）。
- `DelegateSet` による鍵を持たない代理（`/proxy`）。
- `Batch`（内側の取引は最大 8 件）。`ALL_OR_NOTHING` は複数の募金箱への寄付（`/give`）、マッチングの枠、商品券の払い戻し（店と発行者口座の `BatchSigners`）に使います。`INDEPENDENT` は期限切れエスクローの返還、ボーナスの Check、備え募金の解放、商品券の回収に使います。
- `ripple_path_find` と `SendMax` による DEX と AMM の寄付。スリッページは 1% で制限し、部分的な支払いは行いません。
- 早期の寄付者へのボーナス用の `CheckCreate` / `CheckCash` / `CheckCancel`。`TrustSet`。
- 圏外の支払い。`TicketCreate`。圏外の QR 支払いの上限は 20 XRP / 100 RLUSD / 100,000 MPT で、店の QR に額が入ります。大きい金額は `PaymentChannel` の請求で扱います（`SettleDelay` は 3 日、QR の読み取りと閉じるボタン、店が中継する `PaymentChannelClaim`）。使われなかった Ticket は `AccountSet` で無効にします。
- すべての取引に `SourceTag` `0x45434F` を付けます。構造化された文脈を持つ取引には `xrp.eco/<kind>/v1` のメモ（1024 B 以下）を付けます。署名の前に `simulate` を実行します。`/api/call/ice` では `x402` の支払いを扱います。
- `tools/audit.ts` は、台帳の履歴から救援の規則を再計算し、`public/audit/report.json` に署名します。

### 台帳の外に実装済み

- パスキーのウォレット（`/wallet`、`/join`）。ブラウザで WebAuthn PRF から鍵を導き出します。秘密の数字によるバックアップがあります。5 言語のオフラインで使える PWA です。運営者のアカウントは Better Auth で管理します（サインアップのメール確認は作ってあり、既定では無効です: [運用](docs/maintenance.md#サインアップのメール確認-既定は無効)）。
- 災害時の運用: `/anpi`、`/proxy`、`/contacts`（64 ビットの通話ルーム、PBKDF2 を 600,000 回反復した AES-256-GCM のバックアップ）、`/news`（Web Push）、`/map`、`/board`（一覧で署名を確かめる。投稿は台帳に載せない）、`/call`。
- AI チャット（`/agent`）、読み取り専用の MCP（`/mcp`。`batch_query`、`describe_api`、QuickJS-WASM のサンドボックスで動く `run_code`）、OpenAPI、`vp test`、`docs/charts/` の TLA+ のモデル 3 件（設計を表すもので、TLC で手作業で確かめます。アプリのコードは検査しません）、`docker compose up`。
- `/relief` の給付の決まり。支援法に基づく世帯ごとの上限（すべての寄付元を合わせて 300 万円、一人世帯は 225 万円）と、寄付元ごとの条件（地域、被害の区分、期間、使い道）を Layer 3 のカードに示します。給付ごとの期限、宛先、返還は台帳が守り、地域、区分、上限はアプリが守ります。検証ボタンと `tools/audit.ts` がこれらを計算し直します（[決まり](docs/architecture.md#給付の法令ルール)）。
- AI による被害の評価（[方法、情報源、段階](docs/oracle.md)）。Workers AI が報告ごとに被害を数え、コードが区ごとに点数を付けます（`ward-score/1`）。点数から深刻度の段階が決まります（25 未満は 0、25 以上は 1、50 以上は 2、75 以上は 3。段階 1 以上の区を対象として示します）。段階が変えるのは国際救援基金の法令外の給付だけで、定額に段階ごとの 100 / 125 / 150 / 200 % を掛け、1 世帯 50 万円を上限とします（メモの `rule: "intl-tier/1"` と `sev`）。どの区が対象になるかと、国と都道府県の基金の給付は、自治体の集計に法令を当てて決まります。評価の記録（モデル、プロンプト、入力と出力のハッシュ）は災害ごとに残し、そのハッシュを各給付のメモ（`orc`）に入れます。検証ボタンと `tools/audit.ts` は、給付の記録が公開されたものと同じで再計算と一致するか（PASS、DIVERGED、NOT_RECORDED）を示します。段階を入れる前の給付は `rule` を持たず、定額で検証します。
- Cloudflare Turnstile による人の確認。サインアップと faucet のボタンのすぐ近くに置き、期限が切れる前に更新し、失敗したときは理由を示してやり直せます。

### この先

残りの作業は、[ROADMAP-ja.md](ROADMAP-ja.md) が 3 つの段階に分け、段階ごとに次へ進む条件を決めています。リポジトリの公開（所有者の作業）、自分たちだけで作れるもの（ブラウザだけで行う照合、スマホを持たない世帯の受け取りカード、2-of-3 の署名者ごとの鍵から）、そして自治体か NPO との訓練、法務と税務の確認、mainnet での運用と、ルールの強制とサーバーへの信頼を台帳へ移すことです。

## 信頼と限界

- テストネットだけ。ライブのデモと Docker イメージはテストネットを使います。`XRPL_NETWORK=xrpl:mainnet` にすると、フォーセットと、テストネット専用の機能はすべて隠れます。ただし、資金決済法と税の問題は未解決です（[ROADMAP-ja.md](ROADMAP-ja.md)）。まだ実際のお金を集めないでください。RLUSD のエスクローは発行者にも依存します。`AllowTrustLineLocking` フラグが必要で、テストネットの発行者はそれを有効にし、メインネットの発行者は無効にしています。
- 残っている信頼。寄付のエスクローの解放鍵はサーバーが持つので、鍵が漏れると早く解放されるおそれがあります。`/relief` では、災害ごとの `ECO_RISAI_<event>` により、同じアカウントへの二つ目の資格を台帳が拒否します（`tecDUPLICATE`）。一方で、異なるアカウントをまたぐ住民 ID のハッシュの照合と、`EscrowCreate` の前の資格の確認は、アプリが行います（台帳は資格と `EscrowCreate` を結び付けません）。資格を発行するデモの自治体は、テストネットでは 2-of-3 の XRPL マルチシグ（cosign-server、cosign-oracle、cosign-reviewer。`tools/demo/relief-accounts.ts --multisig --apply` で適用）で、マスターキーは無効です。そのため、職員一人だけでは世帯を資格ありにできません。ただし、テストネットでは三つの署名鍵すべてがデモの一つのシードから来ており、二人目の職員が承認するとサーバーが二つ目の署名を自分で加えます。デモの市町村の被害集計と世帯の区分は合成の入力です。誰でも `vpx tools/audit.ts`（`/status`）で、台帳から給付と募金箱の合計を検証できます。または `/join` からテストネットの流れを試せます。台帳に入るまで、オフラインの Ticket 支払いは二重に使えるおそれがあるため、QR ごとに 20 XRP、100 RLUSD、100,000 MPT の上限を設けています。全体は [docs/security.md](docs/security.md#残る信頼とリスク) にあります。
- 救援デモはサーバーが動かします。`/relief` のすべての口座（基金の寄付者、世帯、代理人、発行者）は、一つのサーバーの秘密から導かれたテストネットの口座です。サーバーはそのすべてに署名します。そのため、そこの世帯は独自の鍵を持ちません。住民 ID はソースコードの中のモックの文字列です。デモで返還を見せるため、エスクローは既定では 1〜3 分で切れます。職員は代わりに、寄付者ごとに 7 日から 30 日の期間を選べます。台帳は期限の切れたエスクローを自動では戻しません。誰かが `EscrowCancel` を送る必要があります。ここでは保守用の口座が、毎分確かめる cron から送ります。期限から 1 分（`KEEPER_GRACE_SECONDS`）を過ぎたものを返します。XRPL のどのアカウントも、同じ `EscrowCancel` をもっと早く送れます。アプリのボタンは期限の 10 秒後から使えます。台帳は期限を直前の台帳の確定時刻と比べるためです。
- サーバーに利用者の鍵はありません。訪問者や運営者のウォレットの鍵は、パスキー（WebAuthn PRF）から導き出され、ブラウザの中だけで使われます。サーバーは自分用の署名のシードを三つ持ちます。テストネットのフォーセット（`XRPL_FAUCET_SEED`）、xrpeco 専用の検証口座（`ECO_SENBAZURU` と `ECO_KAIHO` の資格に使う `XRPL_VERIFIER_SEED`）、テストネットの救援デモのシード（`RELIEF_DEMO_SEED`）です。ほかに、備え募金の解放の答えとマッチングに使う秘密（`MATCH_SECRET`）も持ちます。

## 自分で動かす

Cloudflare のアカウント、API キー、ウォレットのアプリ、手で書いた `.env` は要りません。すべてXRPL のテストネット上で動きます。Docker とソースからの実行は同じポートを使うので、一度に一つだけ起動してください。

| 手元にあるもの | すること                                       | 開く場所                     |
| -------------- | ---------------------------------------------- | ---------------------------- |
| ブラウザ       | 何もしない                                     | <https://xrp.eco/join>       |
| Docker         | `docker compose up`                            | <http://localhost:5173/join> |
| ターミナル     | `vp install && vp run dev:setup && vp run dev` | <http://localhost:5173/join> |

### Docker で

```bash
git clone https://github.com/xrpeco/xrpeco.git && cd xrpeco
docker compose up --wait     # アプリを開けるようになると戻ります: http://localhost:5173/join
docker compose logs -f       # または、ログを表示したまま続ける `docker compose up`
```

Compose を使わない場合: `docker build -t xrpeco . && docker run -p 5173:5173 xrpeco`。

イメージはビルドの途中で依存関係をインストールし、サンプルデータを入れます。M シリーズの Mac で、ベースイメージ二つを既にダウンロード済みの状態では、ビルドに約 2 分半かかり、コンテナの起動から約 20 秒でアプリが応答しました。その後は `docker ps` が `healthy` と表示します。コンテナはおよそ 2.2 GB のメモリを使います。同じイメージは `linux/amd64` としてもビルドして動きます（その Mac でエミュレーションにより、ビルドとヘルスチェックまで確認。ビルドに約 2 分、healthy まで約 1 分）。遅いマシンや負荷の高いマシンでは、最初のリクエストがアプリをコンパイルするので、最初の応答まで数分かかることがあります。`docker compose up --wait` はそのために 10 分まで待ちます。各コンテナは起動時に、独自のランダムな秘密と、独自のテストネットのフォーセット口座を作ります。

ログの最後に、どこから始めればよいかを示す `xrpeco is ready` の案内が出ます。`AI requires authentication`、`Sourcemap`、ファイル監視のエラーの行は、Cloudflare にログインしていない場合に出る想定の行で、無視して構いません。

何もインストールせずにコードを変えるには、`docker compose up --watch` を使ってください。保存したファイルはコンテナにコピーされ、ページが再読み込みされます。

### ソースから

```bash
curl -fsSL https://vite.plus | bash   # `vp` CLI。Node.js と Bun は同梱されます
git clone https://github.com/xrpeco/xrpeco.git && cd xrpeco
vp install         # 依存関係
vp run dev:setup   # .env の作成、コードの生成、イラストのダウンロード（失敗した分は空のままになる）、ローカルのデータベースへのシード
vp run dev         # http://localhost:5173/join
```

インストーラーだけがある状態のマシンでは、三つの `vp` コマンドに 23 秒、10 秒、15 秒かかりました。`vp run dev:setup` は `.env` を自分で埋めます。ランダムな秘密、Cloudflare の常に通る Turnstile のテストキー、このチェックアウト用の新しいテストネットのフォーセット口座と検証用口座です。`vp check` と `vp test` も鍵を必要としません。pull のあとは `vp install` と `vp run codegen` をもう一度実行してください。コマンドと規約は [コードの扱い方](#コードの扱い方) にあります。

### 何も設定しないときに動くもの

Cloudflare にログインしていない新しいクローンで、ソースからと、コンテナの中の両方で確認しました。

- `/join` では四つの手順で進めます。パスキーのウォレットを作る（`localhost` は安全な接続先として扱われます）、「テスト用の XRP を受け取る」を押す、サンプルの募金箱に寄付して受領書を開く、期限切れのエスクローを戻す。最初のテスト XRP は、ローカルのフォーセットが公開のテストネットのフォーセットから自分で補充してそのまま送るため 10 から 25 秒かかります。補充に時間がかかり「補充中」と表示された場合だけ、もう一度押してください。それまでは `/status` が `degraded`（`faucet_low`）を表示します。手順 4 にはテストネット上に期限切れのエスクローが必要で、`RELIEF_DEMO_SEED` が無いローカルの `/relief` は読み取り専用のため、期限切れが見当たらないときは [xrp.eco/relief#monitor](https://xrp.eco/relief#monitor) で試してください。同じウォレットは `/wallet` にあります。
- サンプルの組織者としてサインインできます: `organizer@xrp.eco` / `eco-organizer-dev`（開発専用。一覧は [docs/demo/data.md](docs/demo/data.md) にあります）。
- `/relief` は、実際のテストネットの給付を読み取り専用で表示します。

圏外の支払い、安否報告、掲示板、地図、端末同士の通話、API リファレンス（`/api/docs`）、MCP（`/mcp`）も、鍵を読みません。

サンプルの募金箱はチェックアウトのたびに新しい口座が作られるため、最初は履歴がありません。`vp run demo:seed:ledger` は、テストネット上で実際の取引により、サンプルの寄付と先行寄付を送ります。

| さらに使えるようにするもの               | 設定する値                                                                   | 無いときの動き                             |
| ---------------------------------------- | ---------------------------------------------------------------------------- | ------------------------------------------ |
| `/relief` のボタン（発行、ロック、受取） | `RELIEF_DEMO_SEED`（運用者が保持）                                           | 読み取り専用。ボタンはライブのサイトで押す |
| AI チャットの完全な文                    | Cloudflare のログインと、OpenRouter の鍵を保つ AI Gateway（`AI_GATEWAY_ID`） | 道具が見つけた内容で答える                 |
| 厳しい NAT を越える通話                  | `CF_REALTIME_TURN_KEY_ID` とその API トークン                                | 公開の STUN による端末同士の直接通信       |
| Web Push、IPFS のピン留め、確認メール    | `VAPID_*`、`PINATA_JWT`、`EMAIL_FROM`                                        | そのボタンや手順は隠れる                   |

運用者用のツールは、さらに四つの値を環境変数から読みます。アプリの実行にはどれも要りません。

| さらにできること                                                        | 設定する値            | 無いときの動き                                                                                                                  |
| ----------------------------------------------------------------------- | --------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| `tools/demo/relief-accounts.ts` で救援デモの口座から送る                | `RELIEF_DEMO_SEED`    | `--status` と `--dry-run` は読んで計画するだけ。`--fund`、`--refill`、`--reset-credentials`、`--tickets`、`--multisig` は止まる |
| `relief-accounts.ts --fund` で救援の寄付者を 1 口座 30 RLUSD まで満たす | `RLUSD_FAUCET_SEED`   | tryrlusd.com で寄付者ごとに手で受け取る                                                                                         |
| Turnstile のあるデプロイでフォーセットを使う場面を撮る（`record.ts`）   | `TURNSTILE_E2E_TOKEN` | フォーセットはチャレンジで止まるため、`offline-claim` と `voucher` は撮れない                                                   |
| すべての監査報告を同じ鍵で署名する（`tools/audit.ts`）                  | `AUDIT_SEED`          | 報告は書かれ署名もされるが、署名は一回限りの鍵で行われ、その鍵のアドレスは `<out>.sig.json` に入る                              |

変数とその既定値はすべて [env.example](env.example) と [docs/maintenance.md](docs/maintenance.md#設定) にあります。`env.ts` が正です。Docker では `docker run -e NAME=value` で渡します（`compose.yaml` は、シェルの `RELIEF_DEMO_SEED` を転送します。必要ならほかの任意の変数も `compose.yaml` に追加してください）。自分のコピーを本番に置くには Cloudflare のアカウントが必要で、手順は [docs/maintenance.md](docs/maintenance.md) にあります。

## コードの扱い方

| コマンド                                   | 内容                                                                                          |
| ------------------------------------------ | --------------------------------------------------------------------------------------------- |
| `vp run dev`                               | 開発用サーバー                                                                                |
| `vp check --fix`                           | 整形、lint、型チェック                                                                        |
| `vp test`                                  | 単体テスト（Node）とコンポーネントテスト（Chromium）                                          |
| `vp run hono:smoke`                        | `tools/hono-smoke.jsonl` のリクエストを開発サーバーへ送り、ステータスコードを確認する         |
| `vp run build`                             | 本番ビルド: `fbtee:all`、`art`、その後 `vp build`（`codegen` の後なら `vp build` だけでよい） |
| `vp run db:generate` / `vp run db:migrate` | データベースのマイグレーションの作成 / 適用                                                   |
| `vp run demo:seed`                         | ローカルのデータベースをサンプルデータに戻す                                                  |
| `vp run demo:seed:ledger`                  | サンプルの口座に、テストネットで実際の取引により資金を入れる                                  |
| `vp run docs:paths`                        | ドキュメントに書かれたパスがすべて存在し、各ドキュメントに英語の対訳があるかを確認する        |
| `vp run env:init`                          | `env.example` から `.env` を作成、または補完する。値は残す                                    |
| `vp run secrets:sync`                      | alchemy のスタックの秘密のうち Worker に無いものを入れる（`--dry-run`、`--rotate NAME`）      |
| `vp run deploy`                            | Cloudflare へデプロイする                                                                     |

- 変更を出す前に: `vp check` と `vp test` が通ることを確かめます。ドキュメントを変えたら `vp run docs:paths` と `vpx .agents/skills/doc-sync/scripts/check-sync.ts` も実行します。CI（`.github/workflows/ci.yml`）は、`main` への push と pull request で、鍵なしに次を順に実行します。`vp run env:init`、コード生成、`docs:paths`、`check-sync.ts`、翻訳の検査（`vp run fbtee:prepare` で差分が出ず、`"status": "new"` の項目が残らないこと）、スキーマのずれの検査（`vp run db:generate` がマイグレーションを書かないこと）、最後に `vp check` と `vp test`。実際のブラウザでの確認は `.agents/skills/verify-eco/` にあります。push とデプロイは運用者が決めます。
- Bun と Node: 本番は workerd で動くため、ここで選ぶのは手元のツールの実行環境だけです。`tools/run.sh` は、Bun がインストールされていれば Bun を、なければ Node を使います。`ECO_RUNTIME=node` で Node を強制できます。`vp dev`、`vp build`、`vp test`、`tools/audit.ts` は、常に Node で動きます。`vp run build` と `vp run deploy` は、`tools/run.sh` を通じて `tools/art.ts` を実行するので、同じ選択に従います。
- [jj](https://jj-vcs.github.io/jj/) で並行作業: 人やエージェントごとに一つのワークスペース（`jj workspace add ../xrpeco-<name> --revision main`）を作り、それぞれに一つのブックマーク `feat/<name>` を付けます。git のブランチは使いません。名前の変更、分割、統合などのファイルの移動は、独立した変更に分けます。統合担当者は各ブックマークを `main` の上にリベースし（`jj rebase --branch feat/<name> --onto main`）、`jj log --revision 'conflicts()'` が挙げる変更を `main` へ動かすことはしません。間違えたら `jj op log` と `jj undo` で戻せます。
- 重い作業: 一台のマシンでは、開発サーバー、Playwright、`vp build` のうち同時に動かすのは一つか二つまでにしてください。`vp dev` と `vp run hono:smoke` は依存関係の事前バンドルで競合します。作業が終わったらサーバーを止め、変更を検証するテストだけを実行します（`vp test run <file>`）。

## 使用技術

[Void](https://void.cloud)（Cloudflare Workers 上。D1 は Drizzle、KV、R2、Durable Objects、Queues を使用）、[Hono](https://hono.dev)、[fate](https://fate.technology) を使う React 19、[Better Auth](https://better-auth.com) のパスキー、XRPL 用の [`xrp-dev`](https://www.npmjs.com/package/xrp-dev)（署名はブラウザの中だけ）、Tailwind CSS と daisyUI 5、翻訳に fbtee、Cloudflare AI Gateway 経由の OpenRouter と Workers AI のフォールバック（チャット。`/mcp` は同じ道具を提供しますが、モデルは動かしません）、そして、整形、lint、型チェック、テスト、ビルドのための [Vite+](https://viteplus.dev)。

## ドキュメント

この `README.md` と `ROADMAP.md` は英語が正で、日本語のミラーは [README-ja.md](README-ja.md) と [ROADMAP-ja.md](ROADMAP-ja.md) です。`docs/` 以下のドキュメントは日本語が正で、英語のミラーは `docs/en/` 以下の同じパスにあります（`.agents/skills/doc-sync/SKILL.md` で同期します）。

| 内容                                      | ファイル                                                  |
| ----------------------------------------- | --------------------------------------------------------- |
| 何をするか、しないか                      | [docs/requirements.md](docs/requirements.md)              |
| 災害の想定、規模と水害の設計              | [docs/emergency.md](docs/emergency.md)                    |
| 構造とデータの流れ                        | [docs/architecture.md](docs/architecture.md)              |
| 本番への移行と機能拡張                    | [docs/design-upgrades.md](docs/design-upgrades.md)        |
| 台帳の各取引の意味                        | [docs/transactions.md](docs/transactions.md)              |
| 種類ごとの取引の流れと再設計              | [docs/tx/](docs/transactions.md#取引の流れ)               |
| 状態図と確認しているルール                | [docs/charts/README.md](docs/charts/README.md)            |
| 利用者と障害時の振る舞い                  | [docs/product.md](docs/product.md)                        |
| ハッカソンのメモ（提出と発表）            | [docs/hackathon.md](docs/hackathon.md)                    |
| AI による被害の評価: 方法と段階           | [docs/oracle.md](docs/oracle.md)                          |
| 脅威、秘密、信頼                          | [docs/security.md](docs/security.md)                      |
| 身元と居住の資格                          | [docs/identity.md](docs/identity.md)                      |
| 口座、鍵、ホスト名の変更                  | [docs/accounts.md](docs/accounts.md)                      |
| XRPL の調査メモ（日付つき）               | [research/README.md](research/README.md)                  |
| デプロイと障害対応                        | [docs/maintenance.md](docs/maintenance.md)                |
| テスト                                    | [docs/testing.md](docs/testing.md)                        |
| 技術の選定                                | [docs/tech.md](docs/tech.md)                              |
| 見た目と文言                              | [DESIGN.md](DESIGN.md)                                    |
| 既知の問題と未解決の論点                  | [docs/problems.md](docs/problems.md)                      |
| コードの品質ゲートと UI の文字列          | [docs/pattern.md](docs/pattern.md)                        |
| 最初に見る場所                            | [docs/references.md](docs/references.md)                  |
| デモ: データ、口座、動画、切り替え        | [docs/demo/README.md](docs/demo/README.md)                |
| ロードマップ（英語が正 / 日本語のミラー） | [ROADMAP.md](ROADMAP.md) / [ROADMAP-ja.md](ROADMAP-ja.md) |
| セキュリティの報告                        | [SECURITY.md](SECURITY.md)                                |

## ライセンス

MIT。[LICENSE](LICENSE) を参照してください。セキュリティの報告: [SECURITY.md](SECURITY.md)。

いくつかの画面と、デモ動画のイラストは [いらすとや](https://www.irasutoya.com/) によるもので、著作権は同社にあります。それらはこのリポジトリには含まれず、このリポジトリのライセンスの対象ではありません。`vp run art` が、アプリが表示するイラストを `public/art` にダウンロードします（ビルド、デプロイ、`dev:setup` がこれを実行します）。`dev:setup` や Docker のビルド中にダウンロードが失敗しても、セットアップは続き、そのイラストの場所は空のままになります。
