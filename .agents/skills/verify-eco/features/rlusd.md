# RLUSD gifts

A donor with a wallet can give RLUSD to a RELIEF box once the box has an RLUSD trust line (the organizer opens it with `Also receive RLUSD`), and can pledge RLUSD into a SONAE box's escrow with no trust line on the box (the box's own EscrowFinish creates it). RLUSD totals stay on their own line and are never converted.

## Sub-features

- `rlusd-currency` (donation boxes, kind `RELIEF`; the toggle, its notices and `Pay with` are in `src/campaign/ui/DonateCurrency.tsx`, the balance lines in `DonateAmount.tsx`, rendered by `DonateForm`) shows the `Currency` choice `XRP` / `RLUSD` (XRP pressed by default). `RLUSD` is disabled with `This box cannot receive RLUSD yet: its organizer has not opened an RLUSD trust line.` when the box has no line, and `This box cannot take RLUSD right now: its trust line is frozen or full.` when it does but cannot take more. The `RLUSD` option renders only on a network with an official RLUSD issuer. With `RLUSD` chosen the form says `RLUSD gifts do not release a sponsor's match.`
- `rlusd-pledge` (SONAE boxes, `SonaeDepositForm`, `escrowBlocker` in `src/xrpl/rlusd.ts`): `RLUSD’s issuer does not allow deposits into escrow on this network yet.` (no `lsfAllowTrustLineLocking`) shows even while XRP is picked and disables `RLUSD`. Once `RLUSD` is picked: `This fund cannot take RLUSD: the issuer has deep-frozen its RLUSD trust line.` or `You do not hold that much RLUSD.` (also for a frozen donor line). The box needs no trust line beforehand. Without an RLUSD issuer the toggle is hidden.
- `rlusd-donor`: with `Pay with` = RLUSD and no donor trust line, `You need an RLUSD trust line first. Add one in your wallet.` (link to `/wallet`); with a token as `Pay with`, `You hold <n> <asset>.`; with XRP, `You can send up to <n> XRP (the rest is the ledger reserve).`
- `rlusd-pay-with`: the `Pay with` select always shows: XRP, then the official RLUSD (on networks that have it, held or not), then the wallet's other tokens. It picks how the gift is paid; any asset other than what the box receives is converted in the same Payment (SendMax/Paths), in either direction; the form shows `The box receives <amount> <currency>. You pay about <cost>, at most <max>.` or `No route from this asset to this amount right now. …`, and quotes again before signing, refusing if the price moved past the max (`src/campaign/ui/DonateForm.tsx` `payWith`, `src/campaign/donation.ts`). Not driven by the `rlusd` journey.
- `rlusd-total` adds `RLUSD gifts received` under the XRP figures only when the total is above zero, with `RLUSD is not converted to XRP and does not count toward the goal.`
- `rlusd-csv` makes the `Download CSV` columns `amount` and `currency` (it replaced `xrp`); every row names its currency.
- `rlusd-give` (`/give`) says `This basket sends XRP. To give RLUSD, open a donation box and choose RLUSD there.`

## How to get to it (user POV)

- A box page → the donate form → `Currency`. The organizer sees `Also receive RLUSD` on their own box.

## Driving it with Playwright

Preconditions: the virtual authenticator creates the wallet; `csv` also needs the ledger precondition (`doctor` shows no WARN).

- **Currency.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" rlusd`. Result: `XRP` is pressed, `RLUSD` is disabled with the no-trust-line reason, and no `RLUSD gifts received` shows (`currency.png`).
- **CSV.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" csv`. It checks `Every transaction`, then `Download CSV`. Result: the header starts `date,direction,counterparty,label,amount,currency,message,` and every row has `XRP`. With no transactions it FAILs naming the missing precondition.
- **DB check.** `$V sql "select id, rlusdGifts, rlusdMicro from campaign_ledger"`: `ashikita-roofs` shows 3 / 14945000 (synthetic `DEC0DE…` rows from the seed) until the indexer cron replaces it with what the testnet account holds; other seed boxes show `0` or no row. `/c/ashikita-roofs` then shows `RLUSD gifts received 14.945 RLUSD`.
- **Pledge.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" pledge`. Result: on an unreleased SONAE box a new wallet sees `Deposit in escrow`; after `RLUSD` the label is `Amount in RLUSD` and, holding no RLUSD, the form says `You do not hold that much RLUSD.`; no line mentions a missing trust line (`pledge-rlusd.png`). Nothing is sent.
- **Send / accept (manual, real testnet).** Needs a box with a trust line to the testnet RLUSD issuer and funded wallets; not in `journeys.mjs`.

## Gotchas

- The no-trust-line reason depends on testnet `account_lines`; an unreachable testnet shows no reason, not a wrong one.
- An indexed box lists the server's `rlusd_flow` rows plus newer ones from the ledger's newest page (`pages/c/[id].tsx`); the total is the index's. On a box that is not indexed, the table and CSV hold the RLUSD rows of up to the newest 2,000 transactions (10 pages of 200; the first page shows at once).
