# Donation basket

`/give` lets a donor pick up to 8 donation boxes, set amounts and pay all of them with one passkey confirmation.

## Sub-features

- `give-no-wallet` shows `Create a wallet to give from this page.` with a `Create a wallet` link (to `/wallet?next=/give…`, so `I wrote it down` comes back with the same `?to=`), while the boxes are listed but disabled until a wallet exists.
- `give-faucet` (not covered by a journey): once a wallet exists but its account is not on the ledger, the page shows `Get test XRP` on testnet (`src/ui/Faucet.tsx`, `pages/give.tsx`), so a new donor can fill the wallet without leaving the basket; it is gone once the account is on the ledger. By hand: create a wallet in a fresh context with a virtual authenticator, then open `/give`.
- `give-rlusd-note` says the basket sends XRP and that RLUSD is given from a box page.
- `give-select` counts checked boxes in the heading `Donation boxes (n / 8)`.
- `give-pay` (wallet + funded account) offers `Amount in XRP for <box title>` per box, or `Total to split in XRP` + `Split evenly` next to the `Total` and `Boxes chosen` stats, an optional `Message for every box (optional, public)`, then one confirmation with the button `Give <xrp> XRP to <n> boxes`, then a `Result` card with per-box `Receipt` / `Explorer` links. One box is a single `Payment`; 2–8 are one `ALL_OR_NOTHING` `Batch`, so one failure applies none (`src/give/basket.ts`, `src/xrpl/send.ts`).
- `give-direct` (`Give XRP directly`, `src/give/ui/DirectGive.tsx`): curated mainnet accounts with `Address and tag`, `Open in your wallet`, `Open in Xaman`, `Explorer`, `Source (checked <date>)` and a `QR code` toggle. On testnet it says the app cannot send real XRP and hides the in-app send form.

## How to get to it (user POV)

- Nav `Give` → `Donation basket` (header dropdown, `Open menu` drawer and footer) → `/give`; `/search`'s curated rows link `Give directly` → `/give`.
- On the home page, press `Give to several`, tick `Add to the basket` on the cards, then `Continue`; or a directory row's `Add to basket` link (RELIEF rows only). Both open `/give?to=<id>,<id>` with those boxes already checked. The monthly reminder opens `/give?to=<ids>&amount=<xrp>`, which also fills the amounts.

## Driving it with Playwright

Preconditions: `$V doctor` healthy; a fresh context (no `eco:wallet`).

- **No wallet.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" give`. Result: the text `Create a wallet to give from this page.` appears.
- **Select (with a wallet).** The journey creates one, then checks the checkboxes `天草・芦北の地震 避難所に温かい夕食を` and `土砂で孤立した集落に灯油と毛布を`. Result: the heading reads `Donation boxes (2 / 8)`.
- **Pay (manual recipe, not in journeys.mjs).** Needs the ledger precondition: after a testnet reset the seed wallets are unfunded until `demo:seed:ledger` reruns, and the submit button stays disabled. In one context with the virtual authenticator, run `wallet-prf.mjs`'s steps with `--import <kenji seed from $APP/.void/seed-wallets.json>`, then on `/give` select boxes, set amounts and confirm. Prove it with a `Receipt` per box, then `$V cron` and a `ledger_flow` row per hash.

## Gotchas

- The journey's boxes come from `src/demo/prodSeedData.ts` (imported by `db/demo/data.ts`). `天草・芦北の地震 避難所に温かい夕食を` has a deadline of 2027-01-31 JST and the loader drops boxes past their deadline, so after that date the `give` and `reminder` journeys can no longer find its checkbox: move the seed deadline forward first.

- Only open `RELIEF` boxes are listed (9 in the seed, as of 2026-12; at most 8 can be checked, `BATCH_MAX`): `pages/give.server.ts` leaves out closed boxes and boxes past their deadline, and `SONAE` boxes take escrows elsewhere. A box closed by the `account` journey therefore never shows here.
- Paying sends real testnet XRP from a seed wallet, permanently. The ledger-backed journeys (`campaign`, `home-pref`) read their expected figures from the ledger, so they follow the payment once `$V cron` has indexed it; run `give` payments last anyway, because a payment between the journey's read and the page's read makes them differ for a minute.
