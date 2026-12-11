# デモ動画の台本（場面ごと）

> 提出する動画は v3 (`tools/demo/assemble-v2.ts --style v3`、15 場面、日本語 294.5 秒・英語 285.8 秒) で、`docs/media/demo.{ja,en}.mp4` にあります。文言と場面は `assemble-v2.ts` の `beatsJa` / `beatsEn` と、v3 用の差し替え (`V3_TEXT`・`V3_CLIPS`) が正で、章立ては [youtube.md](youtube.md) にあります。この文書は、動画が使う録画の場面 (`record.ts`) と撮り方の記録です。

- 主人公: 墨田区で一人暮らしの佐藤さん（78 歳、世帯 `hh-sato`）。画面の名前は「墨田区 世帯モデル A（78歳・単身）」。スマホが苦手なので、資格を持つ代理人が受け取る。
- 4 つの層の公式の名前は、v2 の各場面のバッジ（`badge`。例「Layer 1 · 受給資格の検証 · …」）と、`/relief` のカードの見出し（「第1層・受給資格の検証 (Verified eligibility)：…」〜「第4層・期限と返還（Expiry and reversion）：…」）に出す。
- 撮る先: 本番 `https://xrp.eco`（testnet のみ）。mainnet には触れない。安否の報告を書き込む `anpi` だけは、手元で立てたビルドで撮る（本番に公開の報告を残さないため）。
- 画面の言語: 1 本の動画に出すアプリの画面は 1 つの言語にそろえる。日本語版は日本語の画面の録画（`film<N>`）、英語版は英語の画面の録画（`film<N>-en`。同じコマンドに `--locale en-US` を足して撮る）を使い、`--lang en` で組み立てる。`assemble-v2.ts` は録画の言語を確かめないので、`beatsJa` / `beatsEn` の `clip.file` が正しい回を指しているかを確かめる。
- ウォレットの控えの言葉（鍵そのもの）は映さない。`record.ts` の `createWallet` は、ウォレットを作るところを丸ごと録画から外す。
- スローガン: 「安全に託し、台帳で確かめ、直接届ける。」/ "Safe to give. Open to verify. Direct to reach."
- 読み上げ: `assemble-v2.ts` が edge-tts（`uvx`）で文ごとに合成する。日本語は `ja-JP-NanamiNeural`（`-3%`）、英語は `en-US-AndrewMultilingualNeural`（`-2%`）で、高さは変えない。前後の無音は削らず、文の間に日本語 0.42 秒（20 文字以下の文は 0.55 秒）、英語 0.38 秒の間を置く。読みだけを直す辞書は `normalizeSpeech`（字幕は元の文のまま）。仕上げは `loudnorm` で `-15 LUFS`。BGM は付けない。

## 撮り方

撮影は回に分けます。場面は 1 回の実行の中で順に走り、ブラウザに残るもの (受け取りコード) を次の場面へ引き継ぐので、`escrow` → `claim` → `expiry` は同じ回で撮ります。手順の詳細は [checklist.md](checklist.md)。どの場面をどの回から取るかは `tools/demo/assemble-v2.ts` の各場面の `clip.file` にあります。

`record.ts` は場面ごとに 1920×1080 の mp4 と、同じ名前の `.json` を書き出します。ページは 1280×720 の配置のまま 1.5 倍に描くので、文字は拡大しても崩れません。`.json` にはポインタが指した場所と、撮ったときの画面の言語が入ります。`assemble-v2.ts` は `.json` を読まず、`clip` の `start`・`end` で切り出した録画をそのまま使います。指している間は、その場所を橙の枠で囲み、まわりを少し暗くします。

準備や台帳の待ち時間は、録画から切り取ります (`record.ts` の `offCamera`)。ウォレットを作るところ、証明の発行、取引が台帳に載るまでの待ち、ページが白い画面から描き終わるまで (`openReady`)、エクスプローラーが取引を描き終わるまで (`showTransaction`) がそれで、場面は撮ったときの速さのまま見せられます。

```bash
vp run fbtee:all                       # src/translations が無いと tools が起動しない
vpx tools/demo/record.ts --preflight   # 読み取りだけ。FAIL があれば撮らない
# film34: credential・alerts・box。資格が発行済みなら、発行した CredentialCreate をエクスプローラーで見せる（--credential-tx）
# credential は発行者が 2-of-3 なので、世帯がまだ資格を持っていないときは 1 人目の職員の依頼、2 人目の承認、エクスプローラーの署名者 2 人までを撮る
# 手元のインスタンスでは seed の admin と organizer が 2 人の職員になる。本番で撮るときは 2 人目のサインイン状態を --storage-state-2 で渡す
vpx tools/demo/record.ts --out tools/demo/out/film34 --storage-state tools/demo/out/staff.json --storage-state-2 tools/demo/out/staff2.json --scenes credential,alerts --credential-tx <CredentialCreate のハッシュ>
# film36: escrow・refusal・claim・expiry。エスクローが増える（佐藤さんの分は 2 件）。refusal は資格の無い新しいウォレットから受け取りを送り、台帳に拒否させる
vpx tools/demo/record.ts --out tools/demo/out/film36 --storage-state tools/demo/out/staff.json --scenes escrow,refusal,claim,expiry
# film43 / film41 / film40: eligibility・verify。verify は film36 の国のエスクロー（メモに AI の記録のハッシュ orc がある）を --verify-tx で選ぶ
vpx tools/demo/record.ts --out tools/demo/out/film43 --storage-state tools/demo/out/staff.json --scenes eligibility
vpx tools/demo/record.ts --out tools/demo/out/film41 --storage-state tools/demo/out/staff.json --scenes verify --verify-tx <EscrowCreate のハッシュ>
vpx tools/demo/record.ts --out tools/demo/out/film40 --scenes box
# film37: エスクローを作り、閲覧者が自分のウォレットで期限切れの返還を送る。返還のウォレットは新しく作り、testnet のフォーセットから入金する
vpx tools/demo/record.ts --out tools/demo/out/film37 --storage-state tools/demo/out/staff.json --scenes escrow,self-return
# film41a: 安否確認。手元のビルドで撮る（vp run build のあと vp preview。Service Worker があるのはビルドだけ）
vpx tools/demo/record.ts --url <手元のビルドの URL> --out tools/demo/out/film41a --scenes anpi
vpx tools/audit.ts --out public/audit/report.json   # 給付が増えたので、照合レポートを作り直す
vpx tools/demo/assemble-v2.ts --lang ja  # demo-v2.ja.mp4 と demo-v2.ja.srt。英語は --lang en
```

`hh-sato` に開いたエスクローが残っていると `credential` が止まります。`/relief` の「期限切れを一括返還」で返してから撮り直します。エクスプローラーが取引の結果（Success）を出すまで最大 60 秒待つので、その間は録画から切り取ります (`record.ts` の `showTransaction`)。

`anpi` は仮想パスキーで新しいウォレットを作り（録画には入りません）、安否を 1 回送り、家族が見るページを開き、そのあと電波を切って保存済みのページを開き、もう 1 回送って、電波を戻すと届くところまでを撮ります。Service Worker が要るので、開発サーバーではなくビルドで撮ります。

### いまの動画に入っていない場面

`offline-claim`（代理人が圏外で Ticket に署名し、別の端末が中継する）と `voucher`（商品券の発行、配布、加盟店での支払い）は、`record.ts` に場面がありますが、いまの動画には入っていません。どちらも英語の文言で画面を操作するので、英語の画面でしか撮れません。`voucher` は募金箱のページで発行する手順のままで、いまの画面では撮れません。`offline-claim` を撮るなら `--out tools/demo/out/film12-en`（`escrow,offline-claim`）に撮り、`beatsEn` の `clip.file` から指して `--lang en` で組み立てます。

- `offline-claim` は準備に 67〜90 秒かかり、その間に国際の 60 秒のエスクローが期限を過ぎて cron に返されるため、`expiry` と同じ回では撮れません。代理人の `ECO_DAIRI` は 24 時間で失効し、期限内の代理人は発行者全体で 3 つまでです（409 `proxy_limit`）。faucet を通すには `TURNSTILE_E2E_TOKEN` を環境変数に入れます（値は `xrpeco-infra` の状態にあります）。

## 取引ハッシュの取り方

| 取引                                                      | どこで取るか                                                                                                           |
| --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `CredentialCreate` / `CredentialAccept`、`DepositPreauth` | record.ts が書き出す out/ 以下の `hashes.json` の `credential` と `credential:api`。画面では手順ボタンの下の緑のリンク |
| 佐藤さんの 2 つの `EscrowCreate`                          | `hashes.json` の `escrow` / `escrow:api`。画面では監視表の各行の `Seq #…` リンク                                       |
| `EscrowFinish`（`CredentialIDs` 付き）                    | `hashes.json` の `claim:api`。監視表で「受け取り済み」の行のリンク（`settleHash`）                                     |
| `EscrowCancel`                                            | `hashes.json` の `expiry:api`。監視表で「支援団体へ返還済み（EscrowCancel）」の行のリンク                              |
| 後から全部                                                | `curl -s https://xrp.eco/api/relief-ledger \| jq '.grants[] \| select(.householdId=="hh-sato")'`                       |

エクスプローラーは `https://testnet.xrpl.org/transactions/<hash>`。

## 場面

`assemble-v2.ts` の各場面が使う録画です（`clip.file` が正）。英語版は同じ場面を `film<N>-en` から取ります。

| v2 の場面                                        | 録画 (`clip.file`)                                                        |
| ------------------------------------------------ | ------------------------------------------------------------------------- |
| 01-open, 06b-repeat, 09-offline-arch, 12-closing | なし（カード）                                                            |
| 02-alerts, 05-credential                         | `film34/02-alerts.mp4`, `film34/01-credential.mp4`                        |
| 03-anpi                                          | `film41a/01-anpi.mp4`                                                     |
| 04-statute                                       | `film43/01-eligibility.mp4`                                               |
| 06-escrow, 07a-refusal, 07-claim, 08-expiry      | `film36/01-escrow.mp4`〜`04-expiry.mp4`（escrow, refusal, claim, expiry） |
| 08b-return                                       | `film37/02-self-return.mp4`（escrow, self-return）                        |
| 10-verify                                        | `film41/03-verify.mp4`                                                    |
| 11-box                                           | `film40/01-box.mp4`                                                       |
| 13-outro                                         | なし（`wafu.ts` の結びカード）                                            |

v3 (`--style v3`) は `tools/demo/out/demo-v3.{ja,en}.mp4` を書きます（圧縮して `docs/media/demo.{ja,en}.mp4` に置く）。冒頭の三つの壁と締めの信頼の境界はカードのまま、ほかの場面はアプリの画面を全面に出し、字幕を重ねます。上の録画に加えて次の 2 回を撮ります（場面 proxy / return は `record.ts`、どちらも台帳に何も送らない）。

- `film51`: `--scenes proxy`。撮る端末で新しいウォレットを作って撮る。09-offline-arch に使い、ナレーションも代理報告と紙の商品券の話にする (`V3_TEXT`)。
- `film52`: `--scenes return --return-tx 1A4D0566D1070C4A588763FE156F677B9CF8AEF67A41CF8B89FA5735C9EC48D2`。再被災の上乗せの EscrowCreate をエクスプローラーで見せ、06b-repeat に使う。
- `film53`: `--storage-state tools/demo/out/staff.json --scenes eligibility`。被害マップのあとにオラクルの表（スコアバー）を撮る。04-statute に使う。
