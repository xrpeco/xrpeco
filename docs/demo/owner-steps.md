# 所有者の手順（上から順に実行するだけ）

公開までに、所有者にしかできないことを、実行する順に並べます。詳しい理由と細部は、すでにある文書を指します。ここには書き写しません。

- デプロイ前の確認と台帳の索引の作り直し: [maintenance.md](../maintenance.md) の「デプロイ前の確認」。秘密・マイグレーション・索引は、`vp exec void db status` と `vp exec void secret list` で確かめます。
- 撮る前の確認 (口座、お金、ブラウザ): [checklist.md](checklist.md)
- 台本: [script.md](script.md)

各手順は、コマンド、**目安の時間**、**取り消し方**、**確認方法**の順です。時間は、この手順の途中まで実際に流して測れたものだけ「計測」と書き、ほかは「未計測」です。送金・デプロイ・秘密の登録は、所有者が決めます (読み取りだけの手順にはそう書いてあります)。

## 0. 準備 (読み取りだけ・デプロイしない)

`maintenance.md` の「デプロイ前の確認」の 1〜4 を済ませます。`git status` が clean で main と同じコミット、`vp install && vp run codegen`、`vp check`、`vp test`、`vp build`、`vp exec void account login`、`vp exec void db status` と `vp exec void secret list`。

- 目安: `vp check` と `vp build` は 1 分前後 (計測)、`vp test` は数分 (`final-check.sh` の注記)。
- 取り消し: 不要 (何も変えない)。
- 確認: `db status` の `pending` に出る未適用のマイグレーションが、公開前に流すと決めた分と一致すること。

## 1. 秘密 `MATCH_SECRET` を入れる

> 注: 本番では `alchemy.run.ts` (`xrpeco-infra`) が生成し `vp run secrets:sync` で同期済みです ([maintenance.md](../maintenance.md#void-が作らない資源と本番の秘密-alchemy))。`xrpeco-infra` を使わない環境でのみ手動設定します。

```sh
openssl rand -hex 32 | tr -d '\n' | vp exec void secret put MATCH_SECRET
```

- 目安: 数秒 (未計測)。値は画面に出さず、誰にも見せない。
- 取り消し: `vp exec void secret delete MATCH_SECRET` で止められる (マッチング寄付だけが止まる。[maintenance.md](../maintenance.md) の「機能を止める」)。**入れ替えは、口が 1 つでも預けられたあとにしない**。すでに預けられた口は開けられなくなり、期限後にスポンサーへ戻る。
- 確認: `vp exec void secret list` に名前が出る (値は出ない)。デプロイのあとの確認は手順 2。

## 2. デプロイとマイグレーション

```sh
vp run deploy
```

`void deploy` は、まだ当たっていないマイグレーションを当てます。**当てる前に復元点を保存して出力するので、その `void db restore` のコマンドを控えます。**

- 目安: 数分 (未計測)。
- 取り消し: 復元点へ戻す (控えたコマンド。[maintenance.md](../maintenance.md) の「D1 を戻す」。**戻したあとの書き込みは消える**)。コードだけ戻すなら、前のコミットを checkout して `vp run deploy`。
- 確認: `vp exec void db status` で `pending` が無い。`/api/match?campaign=<募金箱の id>` が `configured: true`、`/status` に異常が無い。
- 確認 (マッチングの unique 違反): 本番の D1 が、使用済みの寄付を `UNIQUE constraint failed` で断ること。スポンサーの口を 2 つ用意し、同じ寄付 1 件で `POST /api/match` を別々の口へ 2 回出して、2 回目が 409 `already_matched` で返る (503 `unavailable` ではない)。503 なら、`routes/api/match.ts` の `isUniqueViolation` が見る文言を、D1 の実際のメッセージに合わせる。

## 3. 台帳の再索引

デプロイのあとに 1 回だけ。口座を開く入金を寄付に数えない修正は、これから読む取引にしか効かないので、読み直させます。

```sh
vp exec void db execute --remote --file tools/reindex-ledger.sql
```

(確認の質問を省くなら `--yes`。)

- 目安: 流すのは数秒。読み直しは `crons/ledger.ts` が 2 分ごとに回り、1 回あたり約 40 リクエストまで (動きのない箱は 1 リクエスト)。箱の数による (未計測)。追いつくまで、合計と鶴の数が少なく出る。
- 取り消し: 不要。何度流しても、同じ表が読み直しで作り直される (消すのは索引だけで、台帳の取引は消えない)。
- 確認: `vp exec void db execute --remote "SELECT COUNT(*) FROM campaign_ledger WHERE indexedLedger = 0"` が 0。1 つの箱で、画面の合計が、エクスプローラーの入金から口座開設の入金を除いた合計と合う。詳しくは maintenance.md の「台帳の索引を作り直す」。

## 4. RLUSD の補充 (testnet に送金する)

```sh
vpx tools/demo/relief-accounts.ts --refill --dry-run
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --refill
```

dry-run で額と取引を見てから、実行します。デモの世帯が受け取った RLUSD を、元の寄付者へ戻します。

- 目安: dry-run は数秒 (計測)。実行は取引の数による (未計測)。
- 取り消し: 取り消す操作は無い (送るのは、デモの口座どうしの RLUSD だけ)。足りなければ tryrlusd.com で補充 ([checklist.md](checklist.md))。
- 確認: 手順 7 の `--status` で `RLUSD <donor>` が FAIL でない。

## 5. 代理人の Ticket (testnet に送金する)

`record.ts` の圏外の場面 (`offline-claim`) は、代理人の Ticket を自分のウォレットで作る (代理人役の新しいパスキーの口座を faucet で入金し、`/pay` で予約する) ので、**この手順は要りません**。この手順の `--tickets` は、サーバーのデモの代理人 (`relief-accounts.ts --status` の `proxy Tickets`) の Ticket を増やすだけです。`--status` の `proxy Tickets` の WARN は、撮影を止めません。

```sh
vpx tools/demo/relief-accounts.ts --tickets N --dry-run
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --tickets N
```

dry-run が出す、今の Ticket 数と準備金 (1 枚 0.2 XRP × N) を見てから実行します。N は、撮り直しの回数ぶん + 少し (撮影 1 回で 1 枚使う)。代理人の残高が足りないと、実行は止まります。

- 目安: dry-run は数秒 (計測)、実行は 1 取引 (未計測)。
- 取り消し: `--tickets` に取り消しは無い。使わない Ticket は、1 枚ずつ `AccountSet` で消費すると準備金が戻る (圏外の QR を無効にする取引と同じ形。[transactions.md](../transactions.md))。
- 確認: 実行の最後に出る数と、手順 7 の `--status` の `proxy Tickets` が同じ数 (同じ `TicketCount`)。

## 6. 資格のリセット (必要なときだけ)

「1. 資格を発行する」の場面を、もう一度撮り直したいときだけです。発行者は 2-of-3 なので、撮り直して発行するときは、別々の人の `staff` / `admin` のアカウントが 2 つ要ります（1 人目が「1.」を押し、2 人目が `/relief` の「2 人目の署名待ち」で承認する。[checklist.md](checklist.md)）。`--reset-credentials` 自体は、testnet のデモの鍵が 2 人分を署名するので、人の承認は要りません。開いている relief のエスクローがあると、実行は止まります (先に受け取りか返還)。

```sh
vpx tools/demo/relief-accounts.ts --reset-credentials --dry-run
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --reset-credentials
```

- 目安: dry-run は数秒、実行は消す資格の数ぶん (未計測)。
- 取り消し: 消した資格は、撮影の「資格を発行する」の場面が発行し直す (元に戻す専用のコマンドは無い)。
- 確認: 手順 7 の `--status` で、資格の欄が撮りたい場面の状態になっている (見方は [checklist.md](checklist.md))。

## 7. FAIL が無いことを確認する (読み取りだけ)

```sh
vpx tools/demo/relief-accounts.ts --status
vpx tools/demo/record.ts --preflight
```

- 目安: それぞれ数十秒 (未計測)。
- 取り消し: 不要。
- 確認: どちらも終了コード 0 で、FAIL が無い。FAIL が出たら、その行の項目の手順 (多くは 4〜6) に戻る。見方は [checklist.md](checklist.md)。`translations` が無いと `tools/*.ts` は止まるので、先に `vp run fbtee:all`。

## 8. 撮影する

```sh
vpx tools/demo/record.ts --out tools/demo/out/film<N> --storage-state tools/demo/out/staff.json --scenes <場面>
vpx tools/demo/record.ts --url <手元のビルドの URL> --out tools/demo/out/film<N> --scenes anpi
vpx tools/audit.ts --out public/audit/report.json
# 英語版は同じ場面を --locale en-US で film<N>-en に撮る
```

どの回でどの場面を撮るかは [script.md の「場面」](script.md#場面) の表にあります。`record.ts` は本番 (testnet) に、サーバーのデモ口座で送金します。`anpi` だけは、本番ではなく手元のビルドで撮ります。分け方と待ち時間は [script.md](script.md) の「撮り方」にあります。「1. 資格の発行」と「2. エスクロー設定」にサインインが要る本番では、スタッフのアカウントの `--storage-state` を渡します。資格を新しく発行する回では、承認する 2 人目の職員のサインイン状態を `--storage-state-2` で渡します。世帯がすでに資格を持っているときは承認の場面にならず、`--preflight` が出す CredentialCreate のハッシュを `--credential-tx` に渡すと、発行済みの資格を映します。場面の絞り込みは [checklist.md](checklist.md) と `record.ts` の先頭の説明にあります。

`assemble-v2.ts` は場面ごとに、`beatsJa` / `beatsEn` の `clip.file` が指す回の録画を使います (場面と回の対応は [script.md](script.md) の表)。組み立ては 8b。

- 目安: 撮影は台本の長さに近い (未計測)。`assemble-v2.ts` は ffmpeg が要る。
- 取り消し: 撮り直しは、手順 4 (RLUSD) と、必要なら 6 (資格) をやり直してから撮る。`out/` は gitignore で、消しても害は無い。
- 確認: `hashes.json` の `report` に `error` が無い。取引のハッシュを `https://testnet.xrpl.org/transactions/<hash>` で開ける ([checklist.md](checklist.md) の「撮影後」)。

### 8b. デモ動画 v2 を組み立てる

```sh
# escrow,self-return の回は script.md の「場面」の表を参照（英語版は --locale en-US で -en に撮る）
vpx tools/demo/assemble-v2.ts --lang ja
vpx tools/demo/assemble-v2.ts --lang en
```

`self-return` は、期限の短い開いたエスクローが台帳に要ります（同じ回の `escrow` が作る。`self-return` だけを撮るなら `sh tools/run.sh tools/demo/repeat-disaster.ts hh-tanaka` などで作る。台帳に送る）。閲覧者のパスキー・ウォレットを faucet で入金し、期限 + 20 秒に `EscrowCancel` を送るので、cron の返還より先に（期限後 60 秒の窓の内側で）撮ります。`--escrow-tx` で対象を選べます。`assemble-v2.ts` の `08b-return` と `06b-repeat` の取引ハッシュとアドレスはコードに書いてあるので、撮り直したら書き換えます。`demo-v2.{ja,en}.mp4` は、まとめのカード `12-closing` のあとに、無音の QR の結びカード `13-outro` で終わります。

- 目安: `self-return` は期限までの待ちが入る (未計測)。`assemble-v2.ts` は ffmpeg と `uvx` が要る。
- 取り消し: `out/` は gitignore で、消しても害は無い。`self-return` が送った `EscrowCancel` は取り消せない。
- 確認: `ffprobe` で `demo-v2.{ja,en}.mp4` の尺が 300 秒以内。`08b-return` の取引が `https://testnet.xrpl.org/transactions/<hash>` で `tesSUCCESS`（[checklist.md](checklist.md) の「デモ動画 v2」）。

## 9. 公開の直前の確認 (読み取りだけ)

```sh
tools/demo/final-check.sh
```

`vp check`、`vp test`、`docs:paths`、`record.ts --preflight`、本番の `/api/health` と 8 ページを 1 つの表にします。デプロイ先が違うときは `BASE=https://… tools/demo/final-check.sh`。

- 目安: 数分 (`vp test` が遅い)。
- 取り消し: 不要 (何も送らず、デプロイもしない)。
- 確認: FAIL が 0 (終了コード 0)。
