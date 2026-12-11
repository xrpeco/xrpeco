# YouTube description

> English translation of [youtube.md](../../demo/youtube.md). The Japanese file is the source; where they differ, it wins.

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

## Japanese

Title (Japanese): xrpeco: 安全に託し、台帳で確かめ、直接届ける。

The Japanese description is kept in the source file. English rendering:

```
Disaster relief on the XRP Ledger (testnet). The ledger fixes the deadline and that unclaimed money can only go back to its donor; anyone can send the return.

The story of Mrs. Sato, 78, who lives alone in Sumida, Tokyo. After a simulated M7.1 (max shindo 6-upper) quake under Tokyo Bay, a public statute table decides which law covers each ward from its damage tally, and the state and the prefectures' fund each lock RLUSD in separate TokenEscrows (XLS-85). Stolen codes without a credential are rejected by the ledger with tecNO_PERMISSION; an accredited proxy (ECO_DAIRI) claims straight to Mrs. Sato's own account, and unclaimed funds return to their fund after expiry via EscrowCancel (in the video a visitor sends it from their own passkey wallet). In a voluntary repeat-disaster top-up (on top of the statutory aid) the ledger refuses a second aftershock credential with tecDUPLICATE. The video also demonstrates live Verify (PASS), the CLEAN public audit, a glass donation box with Senbazuru paper cranes, Web Push JMA alerts that need no account, a shelter map, and an offline-first safety check.

Live demo (XRPL testnet only): https://xrp.eco/relief
Try on your phone: https://xrp.eco/join
Source: https://github.com/xrpeco/xrpeco
Run it locally: docker compose up

0:00 Opening: the three walls that stop disaster relief
0:24 Disaster info: JMA warnings and earthquake reports by Web Push, shelter map
0:37 Safety check: one tap signs it, also without signal
0:48 Layer 1: a statute table per ward decides eligibility
1:11 The eligibility credential (XLS-70) to Mrs. Sato's (78) account
1:37 Layers 2 & 3: each aid organization locks RLUSD from its own account
1:57 Repeat-disaster top-up: an aftershock credential and a 100,000-yen top-up (voluntary)
2:14 The ledger refuses a claim without the credential (tecNO_PERMISSION); the accredited proxy claims
2:41 Layer 4: expiry and reversion: payouts stop after the deadline
2:57 A visitor returns an expired grant from their own passkey wallet
3:15 Acting for someone: proxy safety reports and paper vouchers
3:33 Independent verification: Verify PASS and ledger audit
3:58 Glass donation box and Senbazuru cranes
4:20 Honest limits, and try it on your phone

Honest limits: testnet only, and all data is simulated. No ledger can verify real-world truth (whether a person exists or suffered damage) on its own. In the relief demo the server holds and signs with testnet keys derived from one secret. A second credential for the same account is rejected by the ledger via per-disaster credentials (ECO_RISAI_<event>); eligibility checks before EscrowCreate and preventing double receipt across different accounts are the app's job. The city office that issues credentials is a 2-of-3 multisig on testnet, but all three keys derive from the same seed and the server holds them, so it is a two-person procedure, not separated keys. RLUSD escrow on mainnet waits for the issuer's AllowTrustLineLocking flag, and legal/tax status is unchecked.

Safe to give. Open to verify. Direct to reach.
```
