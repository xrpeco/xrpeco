# YouTube description

Paste-ready. The source link is https://github.com/xrpeco/xrpeco (private until the owner publishes it; until then visitors get a 404). The timestamps are for the demo video (`docs/media/demo.{en,ja}.mp4`, built by `tools/demo/assemble-v2.ts --style v3`): **4:46 (285.8 s) in English** and **4:54 (294.5 s) in Japanese**, read from each scene's start, with the opening card at 0:00. The two lists differ because each scene lasts as long as its narration. Check them against the uploaded file.

## English

Title: xrpeco: Safe to give. Open to verify. Direct to reach.

```
Disaster relief on the XRP Ledger (testnet): the ledger fixes the deadline and that unclaimed money can only go back to its donor; anyone can send the return.

One story: Mrs. Sato, 78, lives alone in Sumida, Tokyo. After a simulated M7.1 quake under Tokyo Bay, a public statute table decides which law covers her ward, the state and the prefectures' fund each lock RLUSD in separate TokenEscrows (XLS-85) with their own deadlines, an accredited proxy (ECO_DAIRI) claims for her while stolen codes hit tecNO_PERMISSION on-ledger, and unclaimed funds return to their originating fund via EscrowCancel, sent here by a visitor's own passkey wallet. A voluntary repeat-disaster top-up from an international relief fund, on top of the statutory aid, shows the ledger refusing a duplicate aftershock credential (tecDUPLICATE). The video also shows live Verify (PASS), the CLEAN public ledger audit, a glass donation box with Senbazuru paper cranes, Web Push JMA alerts that need no account, a shelter map, and an offline-first signed safety check.

Live demo (XRPL testnet only): https://xrp.eco/relief
Try on your phone: https://xrp.eco/join
Source: https://github.com/xrpeco/xrpeco
Run it locally: docker compose up

0:00 Opening: three walls that stop disaster relief
0:23 Disaster info: JMA warnings and earthquake reports by Web Push, shelter map
0:36 One-tap signed safety check, also without signal
0:51 Layer 1: Verified eligibility: which statute covers each ward
1:11 Eligibility credential (XLS-70) for Mrs. Sato (78)
1:33 Layers 2 & 3: separate RLUSD TokenEscrows from each fund
1:51 Repeat-disaster top-up: an aftershock credential and a 100,000-yen top-up (voluntary)
2:06 A claim without the credential hits tecNO_PERMISSION; the accredited proxy claims
2:29 Layer 4: Expiry & reversion: payouts stop after the deadline
2:44 A visitor returns an expired grant from their own passkey wallet
3:02 Acting for someone: proxy safety reports and paper vouchers
3:18 Independent verification: Verify PASS and ledger audit
3:46 Glass donation box and Senbazuru cranes
4:12 Honest limits and try it on your phone

Honest limits: testnet only, and all data is simulated. No ledger can verify real-world truth (whether a person exists or truly suffered damage) on its own. In the relief demo the server signs with testnet keys derived from one secret. Per-disaster credentials (ECO_RISAI_<event>) let the ledger reject a second credential for the same account, while eligibility checks before EscrowCreate and cross-account duplicate checks run in the app. The city office that issues credentials is a 2-of-3 multisig on testnet, but all three keys derive from the same seed and the server holds them, so it is a two-person procedure, not separated keys. RLUSD escrow on mainnet waits for the issuer's AllowTrustLineLocking flag, and legal/tax status is unchecked.

Safe to give. Open to verify. Direct to reach.
```

## 日本語

タイトル: xrpeco: 安全に託し、台帳で確かめ、直接届ける。

```
XRP Ledger（testnet）上の災害支援。受け取られなかったお金は、台帳の仕組みで元の支援団体・基金へ戻ります。

墨田区に一人で暮らす 78 歳の佐藤さんの物語です。東京湾北部 M7.1（最大震度 6 強）の模擬地震のあと、区ごとの被害件数から対象の法令を公開の表で判定し、国と都道府県の基金が別々の口座から RLUSD を TokenEscrow（XLS-85）にロックします。コードを盗まれても資格のない請求は台帳が tecNO_PERMISSION で拒み、資格を持つ代理人（ECO_DAIRI）が受け取ると佐藤さん本人の口座に届き、未請求分は期限後に EscrowCancel で元の支援団体・基金へ戻ります (動画では閲覧者が自分のパスキーのウォレットから送ります)。法律の支給とは別に国際プールが上乗せする再被災の給付では、余震の資格の二重発行を台帳が tecDUPLICATE で拒みます。さらに Verify の PASS・公開照合 CLEAN・千羽鶴の募金箱・アカウント不要の Web Push 災害通知・避難所マップ・圏外安否確認まで実画面で紹介します。

本番（XRPL testnet のみ）: https://xrp.eco/relief
スマホで体験: https://xrp.eco/join
ソース: https://github.com/xrpeco/xrpeco
手元で動かす: docker compose up

0:00 オープニング: 支援を止める三つの壁
0:24 災害情報: 気象庁の警報・地震情報を Web Push、避難所マップ
0:37 安否確認: ワンタップで署名、圏外でも
0:48 第1層: 区ごとの法令表で受給資格を判定
1:11 受給資格（XLS-70）を佐藤さん（78 歳）の口座へ
1:37 第2・3層: 支援団体ごとに別口座から RLUSD をロック
1:57 再被災の上乗せ: 余震の資格と一律 10 万円（法律とは別の給付）
2:14 資格のない請求を台帳が拒否（tecNO_PERMISSION）、認定代理人が受け取り
2:41 第4層: 期限と返還、期限後は払い出し停止
2:57 期限切れの給付を、閲覧者が自分のパスキーのウォレットで返還
3:15 代わりに手続き: 安否の代理報告と紙の商品券
3:33 独立検証: Verify の PASS・台帳照合
3:58 中身が見える募金箱と千羽鶴
4:20 正直な限界とスマホで体験

正直な限界: testnet のみ、データはすべて模擬です。「本当に実在し被災したか」という実世界の事実は台帳だけでは検証できません。relief のデモでは、1 つの秘密から導いた testnet 用の鍵をサーバーが持って署名します。同じ口座への 2 度目の資格発行は災害ごとの資格（ECO_RISAI_<event>）で台帳が拒みますが、Escrow を作る前の資格の確認と、別の口座での二重受給の防止はアプリの役目です。資格を発行する自治体は testnet で 2-of-3 マルチシグですが、3 つの鍵とも同じシード由来でサーバーが持つため、手順の上の 2 人であり鍵の分離ではありません。mainnet の RLUSD Escrow は発行者の AllowTrustLineLocking 待ち、法務・税務は未確認です。

安全に託し、台帳で確かめ、直接届ける。
```
