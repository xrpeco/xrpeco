# Thank-you cranes and the refund bonus

The thank-you crane (千羽鶴) goes to the donation box, not to a donor: once the box's spending reports cite a payout the ledger shows leaving the box, xrp.eco's verifier issues an `ECO_SENBAZURU` credential to the box account and the box accepts it with its passkey; donors then see `Report verified` on that box's stamp in the stamp book (`/hanko`). After a disaster fund's deadline, any wallet can act as sponsor and send the earliest pledgers (XRP pledges of 1 XRP or more) an early-pledge bonus as Checks from the sponsor's own account; each donor cashes theirs with their passkey.

## Sub-features

- `senbazuru-status` is `GET /api/senbazuru?campaign=<id>` (`routes/api/senbazuru.ts`): `{ verifier, report, credential }`. `verifier` is the verifier's address (from `XRPL_VERIFIER_SEED`, `src/xrpl/verifier.ts`) or null; `report` is `{ donors, tx }` once the ledger confirms a cited payout, else null; `credential` is `{ accepted, link }` once issued. Without a verifier all three are null. Unknown box: 404 `unknown_campaign`.
- `senbazuru-panel` (`src/campaign/ui/SenbazuruBox.tsx`) sits under the heading `Thank-you crane` in the `Spending reports` card of the `Where the money went` tab, shown once the box has reported (`src/campaign/ui/CampaignTabs.tsx` `MoneyTab`). It renders nothing until the status loads, if it fails, or without a verifier. Otherwise it shows `<n> donors gave to this box.`, `Payout the report rests on`, and one state: `No payout cited in the reports is confirmed on the ledger yet, so the thank-you crane cannot be issued.`; `Receive the thank-you crane` (report verified, nothing issued, and this browser's wallet is the box: one flow asks for the crane and accepts it); `The ledger confirms the payout this report cites. This box can receive its thank-you crane with its passkey.` (the same state, someone else); `Accept the crane` (issued but not accepted, the box); `The thank-you crane is issued. The box accepts it with its passkey.` (issued, someone else); `This box holds its thank-you crane…` (accepted).
- `senbazuru-issue` is `POST /api/senbazuru` `{ campaign, challenge, publicKey, signature }`: only the box's own wallet may ask, with a signed proof for `campaign.senbazuru <id>`; the server reads the ledger again and signs once per box. Answers: 400 without the proof fields, 403 `testnet_only` off testnet, 404 `unknown_campaign`, 403 `not_box_owner` (the proof is not the box's), 503 `verifier_not_set_up` without `XRPL_VERIFIER_SEED` (`src/xrpl/verifier.ts`), 409 `no_verified_report` (no confirmed payout), 409 `crane_busy` (the crane is already being issued), else 200 with the hash (200 `{ ok: true, report }` without a hash when the box already holds the crane). The credential's URI is `xrp.eco/senbazuru/v1/<campaign id>/<PAYOUT HASH>/<donors>` (`src/campaign/senbazuru.ts`).
- `senbazuru-hanko`: a donor's stamp for a box that holds its crane shows `Report verified`, linking to `/tx/<payout>` (or `/c/<id>` when the URI names no payout) (`src/ui/HankoStamp.tsx`, `src/hanko/reported.ts`).
- `bonus-panel` (`BonusPanel`, in the `Pledge box` card of a `SONAE` box, under the heading `Early-pledge bonus`) renders nothing before the box's deadline; after it, `Show who earns it` (shown to everyone; disabled until a wallet is open and the bonus amount, top-N and days are filled), then `Send <n> Checks`; and `Receive the bonus` (a donor holding a bonus Check for this box).

## How to get to it (user POV)

- Campaign page of the box → radio tab `Where the money went` → `Spending reports` → `Thank-you crane`.
- Donors: `/hanko` (the stamp book). Wallet: `/wallet` → `What you can receive` for bonus checks.

## Driving it with Playwright

Preconditions: `$V doctor` healthy. `dev:setup` runs `env:init`, which fills an empty `XRPL_VERIFIER_SEED` with a new, unfunded testnet account (`tools/env-init.ts`), so a plain `up` has a verifier and the panel shows; with that seed emptied there is none.

- **Cranes.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" senbazuru`. It uses `niigata-sonae` (reported, nothing paid out on the ledger). Result: the GET is 200 with the keys `verifier`, `report`, `credential` and `report: null`; on `/c/niigata-sonae` → `Where the money went`, with a verifier the `Thank-you crane` heading and the `No payout cited…` text show, without one the panel shows nothing; `Receive the thank-you crane` never shows; an unsigned POST answers 400.
- **Bonus.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" bonus`. Result: on `/c/kumamoto-sonae` (a `SONAE` box with no deadline, so `BonusPanel` renders nothing), neither `Receive the bonus` nor `Show who earns it` appears.
- **Issue / accept / `Report verified` (manual, real testnet).** Needs a verifier, a box whose report cites a payout on the ledger (`amakusa-meals` and its seeded payout, once that box has a spending report naming the hash), the box's own passkey wallet to accept, and a donor wallet for `/hanko`; not in `journeys.mjs`.

## Gotchas

- The seed's `niigata-sonae` has a passed deadline (2026-11-20) and a report, so the bonus panel and the crane panel are visible on it; the `bonus` journey checks an open box instead.
- Issuing is permanent on testnet. While a crane exists for the box the server issues no second one (the ledger check plus the `serverSigning` reservation); if the box does not accept within 1 hour, the hourly sweep deletes it and the box may ask again. Do not POST for a box whose report is verified unless the run is meant to issue.
- Accepting the credential holds the ledger's owner reserve on the box account.
