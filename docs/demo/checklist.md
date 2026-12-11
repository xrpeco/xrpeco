# 撮る前の確認リスト

`tools/demo/record.ts` を本番（testnet）で回す前に、上から順に確かめます。台本は `docs/demo/script.md`。

## 撮る順

撮影は回に分けます。どの場面をどの回から取るかは [script.md](script.md) の「撮り方」にあります。`escrow`・`claim`・`expiry` は受け取りコードを引き継ぐので同じ回で撮ります。`anpi` は安否の報告を書き込むので、本番ではなく手元のビルドで撮ります。

コマンドは [script.md](script.md) の「撮り方」にある順で使い、照合のあとに assemble-v2 を回します。どの回でどの場面を撮るかは [script.md の「場面」](script.md#場面) の表にあります。`escrow,refusal,claim,expiry` の回を撮り直すときは、国の分 (180 秒) が cron で返る (作成から 4〜5 分) まで待ち、`--preflight` で `hh-sato` に開いたエスクローが無いことを確かめます。

- [ ] `staff.json`（スタッフのサインイン）が生きている。サインインには期限があるので、切れていたら入り直す。
- [ ] 資格の発行（「1. 資格を発行」）は、別々の人の `staff` / `admin` のアカウントが 2 つ要る。testnet の発行者は 2-of-3 で、依頼した職員とは別の職員が `/relief` の「2 人目の署名待ち」で承認するまで台帳に載らない（`src/relief/cosign.ts`。[architecture.md](../architecture.md#発行者の-2-of-3-マルチシグ)）。`record.ts` の `credential` の場面は、まだ資格が無い世帯（`--credential-household`）では「1.」を押して 120 秒まで台帳に載るのを待つので、`--storage-state-2` に 2 人目の職員のサインイン状態を渡すと、`record.ts` が 2 人目として入り直して承認まで撮る（手元のインスタンスでは seed の admin と organizer）。すでに発行済みなら何も送らず「発行済み」を見せるだけで、`--credential-tx` に承認済みの `CredentialCreate` のハッシュを渡す。
- [ ] `offline-claim` を撮るなら、その前に期限内の `ECO_DAIRI` 代理人が 3 つ未満（発行者全体で 3 つまで。3/3 だと 409 `proxy_limit` で `offline-claim` が飛ぶ）。`RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --reset-credentials` で消えるのは期限切れだけなので、埋まっていたら 24 時間の期限が切れるのを待つ。
- [ ] `escrow` を撮る回の前に、国と都道府県の基金の RLUSD が 1 回分あるか `--preflight` で見る（1 回分の額は `--preflight` が出す）。足りなければ持ち主が `--refill` を流す。
- [ ] `anpi` を撮る回の前に、手元のビルドが立っている（`vp run build` のあと `vp preview`。`vp preview` には Cloudflare のサインインが要る）。Service Worker があるのはビルドだけなので、開発サーバーでは圏外の部分が撮れない。その URL を `--url` に渡す。
- [ ] `expiry` のナレーションは「ボタンで送る」。cron が先に返してボタンが押せなかった回は撮り直す（行は「支援団体へ返還済み（EscrowCancel）」と出るので画面は正しいが、ナレーションと合わない）。

## 口座とお金（testnet のみ）

- [ ] 翻訳を生成済み: `vp run fbtee:all`。`src/translations/*.json` が無いと `tools/*.ts` は `ERR_MODULE_NOT_FOUND` で止まる（`--preflight` も同じ）。
- [ ] **`vpx tools/demo/record.ts --preflight` を先に回す**（読み取りだけで、送金しない）。次を一覧にして、撮れないもの（FAIL）があれば終了コード 1 で止まる: 本番の健康・ネットワーク（testnet）、サーバーにデモ口座があること、`hh-sato` に開いたエスクローが無いこと、ドナー 3 口座の RLUSD 残高と 1 回分の必要額、`hh-sato` が受け取ったままの RLUSD、各世帯の資格の有無と `--credential-tx` に渡す CredentialCreate のハッシュ、サインインの要否（要るときは `--storage-state` のセッションが生きているか）、デプロイ済みの時刻。
- [ ] 台帳だけを見るなら `vpx tools/demo/relief-accounts.ts --status`（読み取りだけ、シード不要）。ドナー 3 口座の RLUSD と必要額、開いている relief のエスクローの数と期限、資格（`ECO_RISAI` / `ECO_DAIRI`）の状態、デモの代理人の Ticket の残りを出し、撮れないものがあれば終了コード 1。関数は `src/demo/reliefReadiness.ts` で、`--preflight` の台帳の項目も同じ関数を使う。
- [ ] 圏外で受け取る場面（`offline-claim`）は、代理人の Ticket を自分のウォレットで作るので、所有者の `--tickets` は要らない。要るのは、受け取れるエスクローが `claim` の後にも残っていること（国と基金の 2 つが作られていること）と、「1. 資格の発行」と同じスタッフのサインイン（`--storage-state`）。`--status` の `proxy Tickets` の WARN はこの場面には関係しない。
- [ ] 残高が足りない（`RLUSD <donor>` が FAIL）ときは、持ち主が `RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --refill` を実行する（testnet に送金する。鍵は持ち主だけが持つ）。それでも足りなければ tryrlusd.com で補充する。`--refill --dry-run` で額だけ見られる。
- [ ] `hh-sato` に開いたエスクローが残っていれば `/relief` の「期限切れを一括返還」で返す（期限前のものは期限まで待つ）。
- [ ] 「1. 資格の発行」と「2. エスクロー設定」にサインインが要る本番のとき（`sign-in` が FAIL）: リポジトリの直下で `vp exec playwright open --save-storage=tools/demo/out/staff.json <本番の URL>/login`（`staff.json` は生成物で、`out/` は gitignore）。スタッフのアカウントにログインして閉じ（資格を発行して承認するには、もう 1 人の `staff` / `admin` が `/relief` に入れること）、同じパスを `--storage-state` に渡して撮る。`credential` の場面も同じセッションで撮る。資格の発行を撮り直すなら `RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --reset-credentials --dry-run` で削除対象を見てから、持ち主が実行する（開いたエスクローがあるあいだは実行されない）。

## デプロイ

- [ ] デプロイ済みのコミット: 本番はバージョンを返さない。`--preflight` が `wrangler deployments list` の最新の時刻と、そのあとに入った `pages/ routes/ src/ crons/ db/ middleware/` のコミット数を出す（時刻の比較で、コミットそのものは分からない）。撮影に使うコミットは持ち主に確かめ、記録する。
- [ ] 撮る場面の URL がすべて 200: `/relief` `/board` `/c/amakusa-meals` `/agent` `/proxy` `/wallet` `/pay` `/receive`（`tools/demo/final-check.sh` も同じ一覧）。`/c/amakusa-meals` に千羽鶴が出る。
- [ ] `/relief` のカードの見出しが「第1層・受給資格の検証 (Verified eligibility)：区ごとの適用法令」〜「第4層・期限と返還（Expiry and reversion）：期限付きエスクローの監視」で、返還した行が「支援団体へ返還済み（EscrowCancel）」と出る（台本がこの画面を前提にする。出ないなら、この変更がまだデプロイされていない）。
- [ ] `/board` に【デモ】の位置つき報告がある（公開中のアプリに `prod-seed` が入っていること。[data.md](data.md#公開中のアプリに置くデモの行-prod-seed)）。

## ブラウザ

- [ ] 言語: `record.ts` は既定で `--locale ja-JP`（`localStorage['fbtee:locale']` も同じ値に固定）。1 本の動画に出す画面は 1 つの言語にそろえる（[script.md](script.md)）。英語の画面で撮るなら `--locale en-US` で、出力先は `film<N>-en`。別の人のデバイス（`device()`。`offline-claim` と `voucher` で使う）は `--locale` に関係なく en-US で録る。サーバーは常に日本語で描くので、日本語以外のページは言語が切り替わるまで隠す（`pinLocale`。録画では一瞬白くなるだけ）。
- [ ] 通知の権限: Playwright の新しいコンテキストは権限なし。通知のダイアログは出ないので操作は要らない。手で撮るときは「ブロック」にしておく。
- [ ] パスキー: `anpi`・`offline-claim`・`voucher` は仮想のパスキー（CDP の仮想認証器）でウォレットを作る。控えの言葉を映さないよう、ウォレットを作るところは録画に入れない。ほかの場面では使わない。資格・エスクロー・受け取り・返還はサーバーのデモ口座が署名する。
- [ ] 画面: 配置は 1280x720、録画は 1920x1080 (`record.ts` が決める)。ダークかライトかは OS の設定に従うので、撮影中は変えない。

## デモ動画 v2（`assemble-v2.ts`）

`vpx tools/demo/assemble-v2.ts --lang ja|en` が `tools/demo/out/demo-v2.{ja,en}.mp4` と `.srt` を書き出します（ナレーションの読み上げに `uvx` と ffmpeg が要る）。v2 が読む録画は [script.md の「場面」](script.md#場面) の表のとおりで、場面ごとの文言、切り出す秒、取引ハッシュはコードの中にあります。`escrow,refusal,claim,expiry` を撮り直したら、`06-escrow`・`07a-refusal`・`07-claim`・`08-expiry` の録画と切り出す秒、ピルと字幕のハッシュ（`hashes.json` の `escrow`・`refusal`・`refusal:account`・`claim:api`）を書き換える。`refusal` は、受け取りコードを持つ新しいウォレット（testnet のフォーセットで入金、資格なし）から `EscrowFinish` を送り、台帳が `tecNO_PERMISSION` で拒否した取引をエクスプローラーで見せる（台帳に送る）。

- [ ] `escrow,self-return` の回では、同じ回の `escrow` が期限の短いエスクローを作る。`self-return` だけを撮るなら、その前に期限の短い開いたエスクローが台帳にある（`/api/relief-ledger` の開いた、または期限切れの行。無ければ `sh tools/run.sh tools/demo/repeat-disaster.ts hh-tanaka` などで作る。台帳に送る）。`--escrow-tx <EscrowCreate のハッシュ>` で対象を選べる。場面は、新しいパスキーのウォレットを作って testnet のフォーセットから入金し（サインイン不要）、期限 + 20 秒まで待ってから、そのウォレットが `EscrowCancel` を送る。待つ間にサーバーの cron が先に返さないよう、期限後 60 秒の窓の内側で撮る。
- [ ] `self-return` を撮り直したら、`assemble-v2.ts` の `08b-return` にある閲覧者のアドレスと `EscrowCancel` のハッシュ（字幕とピル）を、`hashes.json` の `self-return:account` / `self-return` に合わせて書き換える。
- [ ] `06b-repeat` は録画ではなくカードで、`tecDUPLICATE` と上乗せエスクローのハッシュはコードに書いてある。撮り直した（`repeat-disaster.ts` を流し直した）なら、そのハッシュに差し替える。
- [ ] 動画の最後は、まとめのカード（`12-closing`: 台帳が強制する範囲と、運用に委ねる範囲）のあとに、無音 4.5 秒の QR の結びカード（`13-outro`。v1 の `wafu.ts` のカード）が付く。QR は `/join` を開く（上の「発表直前」の確認と同じ）。
- [ ] 仕上がりの尺が 5 分（300 秒）以内。`ffprobe -v error -show_entries format=duration -of csv=p=0 tools/demo/out/demo-v2.ja.mp4`（英語版も同様）。

## 撮影後

- [ ] record.ts が書き出す out/ 以下の `hashes.json` の `report` に `error` が無い。
- [ ] 取引ハッシュをエクスプローラー（`https://testnet.xrpl.org/transactions/<hash>`）で開けること。
- [ ] 次の撮影に備えて `--refill` で受け取った RLUSD を寄付者へ戻す。
- [ ] 組み立てた動画を通して見て、ウォレットの控えの言葉が映っていないこと、画面の言語が 1 つにそろっていることを確かめる。

## 発表直前の準備（参加者の `/join` と台帳照合）

- [ ] 前日までに、発表で操作する職員（発表者以外）が `https://xrp.eco/signup` で、当日使う端末のパスキーでアカウントを作り、`staff` を付けてもらう。パスキーはホストごとに別なので、ほかのホストで作ったアカウントは使えない。給付のエスクローを作るのは職員 1 人でよい（資格の発行と違い、2 人目の承認は要らない）。前日に一度、下の操作を時間を計って通す。
- [ ] 発表の前に、その職員で `/relief` を開いて世帯「墨田区 世帯モデル A」（`hh-sato`）を選び、「本番の期限（日単位）で預ける」は外し、「もう一度給付する（この世帯は給付を受け取り済み）」に印を付けておく。`hh-sato` はこの災害の受給資格を受諾済みで、受け取り済みの給付があるので、印が無いと `already_paid` で断られる。`hh-nguyen` は国際支援基金の長い期限の給付が開いたままなので `already_open` で断られ、使えない。
- [ ] 発表が始まって約 1 分 20 秒に、給付のエスクローを作るボタンを押す。国（180 秒）と都道府県の基金（120 秒）の 2 件がそれぞれの口座からロックされ、都道府県の基金の分は約 3 分 20 秒、国の分は約 4 分 20 秒に期限が切れる。QR のスライド（`/join` 手順 4）は発表開始の約 3 分 27 秒後に始まる（`slides/slides.md` のスライドごとの秒数の合計）ので、見せている間に返還できる。期限後 1 分の間は、参加者が自分のウォレットの「ウォレットで返還する」（`/relief#monitor`）で `EscrowCancel` を送れる。1 分を過ぎても残っていれば毎分の cron が返還する。出だしが遅れたときは、「もう一度給付する」に印を付けたまま 1 分後にもう 1 件作る。
- [ ] 発表の直前に `vpx tools/audit.ts --out public/audit/report.json` で公開照合レポートが `CLEAN` であることを確かめる（読み取り専用）。
- [ ] 最後のスライドの QR が `https://xrp.eco/join` を開き、パスキー作成→テスト XRP 受取→募金箱寄付→`/relief#monitor` の順に通ることをスマホ実機で 1 回通す。
