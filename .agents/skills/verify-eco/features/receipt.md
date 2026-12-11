# Donation receipt

`/tx/<hash>` renders a printable receipt for a payment to or from a donation box, read from the ledger in the browser, for XRP and for RLUSD (`toRlusdFlows`).

## Sub-features

- `receipt-view` shows amount, from, to, donation box, message (only when there is a memo), date, ledger, result (with `(not yet validated)` while unvalidated) and the transaction hash linking to the explorer, plus a QR code of the page (`Scan to check this receipt against the ledger`) and a note that it is not a tax receipt. The heading names the kind (`receiptKind` in `src/campaign/payout.ts`): `Donation receipt` for a validated, successful payment into a box, `Payout record` for a payment out of a box, `Transaction record` for anything else.
- `receipt-print` provides a `Print / save as PDF` button.
- `receipt-bad-hash` returns 404 for anything that is not 64 hex characters (a lower-case hash is accepted: it is upper-cased first), without touching the ledger. A well-formed hash that the full-history node reports as `txnNotFound` also gets 404 (the page still renders a localized `This transaction is not on the ledger yet (or does not exist)…` message with `Try again`); an unreachable node leaves 200.

## How to get to it (user POV)

- Campaign page → a crane, or the `Every transaction` tab → the hash link (first 10 characters plus `…`) in the `Receipt` column.
- `/give` result → `Receipt`; a box's donate form result → `View receipt` (XRP or RLUSD gift).
- Direct URL `/tx/<hash>`. The seed payout's hash (amakusa-meals → 弁当店) changes every time `demo:seed:ledger` reruns, so the journey reads it from the ledger: the outgoing flow from `payout.from` to `payout.to` (`db/demo/data.ts`) in Clio's `account_tx` for the box.

## Driving it with Playwright

Preconditions: the ledger precondition (the payout exists on testnet; the journey FAILs naming `demo:seed:ledger` otherwise).

- **View.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" receipt`. Result: heading `Payout record` (the seed transaction is a payout), `main` shows the payout's ledger memo (`11/20 夕食 120 食分`) and `<amount> XRP` after `Reading the ledger` clears, and the `Print / save as PDF` button is there. `result.json` keeps the hash. The `campaign` journey reaches a gift's receipt from a crane and checks `Donation receipt`.
- **Bad hash.** The same journey requests `/tx/not-a-hash`. Result: HTTP 404.
- **Second view.** After `$V cron`, `$V sql "select campaignId, direction, drops, message from ledger_flow where hash='<hash from result.json>'"` shows one `out` row of the payout's amount.

## Gotchas

- The receipt reads the public testnet RPC from the browser. If the RPC answers with an error the page shows `The ledger could not be read.` with `Try again`, and a second line from `formatFriendlyError` naming the cause; if it never answers the page stays on `Reading the ledger` (no timeout). Either is a FAIL with the RPC named, not a skip.
- A payment that touches no donation box shows `Not a payment to or from a donation box here.` by design.
- Any transaction renders: one that moves neither XRP nor RLUSD (an `EscrowCreate`, a credential, an MPT voucher payment) shows `Not an XRP payment` as the amount and no message; its `Date` row is filled once the transaction is validated (`src/xrpl/receipt.ts` `readReceipt`). The app links such transactions here too (pledge lists, crane reports, stamps, the agent).
- The journey once found the payout hash but the memo did not appear within 60 s; the cause is not known yet. Look at `receipt.aria.txt` before changing the assertion.
- An RLUSD gift's receipt shows the amount in RLUSD; nothing converts it to XRP. The `Second view` SQL check covers XRP only: RLUSD rows are in `rlusd_flow`, not `ledger_flow`.
- Every GET under `/tx/` shares one `RATE_READ` bucket per IP (600 per 60 s, `middleware/03.limits.ts`), because each view queries Clio without a cache. A 429 there means the bucket ran out, not a page bug.
