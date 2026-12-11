# xrp.eco verification map

This directory is the maintained source for verifying xrp.eco's user-facing behavior. Read the index before driving the app, then use the matching feature file as the recipe. Journey names match `scripts/journeys.mjs`.

## Baseline preconditions

- An instance from `$V up` (`V=.agents/skills/verify-eco/scripts/verify-eco.sh`) with `$V doctor` exiting 0. Never `http://localhost:5173`.
- `eval "$($V env)"` for `BASE_URL`, `EVIDENCE_DIR`, `APP`, `RUN_DIR`, and `PREVIEW_URL` after `$V preview`.
- Seed from `db/demo/seed.ts` + `db/demo/data.ts` (deterministic): users `organizer@xrp.eco`, `organizer2@xrp.eco`, `admin@xrp.eco`; 15 campaigns, RELIEF 9 (`amakusa-meals`, `ashikita-roofs`, `niigata-kerosene`, `noto-mimamori`, `tokyo-kodomo`, `noto-water`, `miyagi-shelter`, `osaka-foodbank`, `hokkaido-winter`) and SONAE 6 (`kumamoto-sonae`, `shizuoka-sonae`, `kochi-sonae`, `okinawa-typhoon`, `hyogo-sonae`, `niigata-sonae`, the last one past its deadline with a spending report, so the thank-you crane and the bonus panel show); 90 anpi (10 hand-written + 80 `resident-*`); 80 posts (26 hand-written + 54 relief-zone posts marked 【デモ】, `db/demo/seed.ts`); 7 news.
- Ledger journeys (marked ⛓) need the one-time `vp run demo:seed:ledger` in the checkout (doctor shows no WARN), plus `$V cron` in this run. Their expected figures are read from the testnet ledger (`ledgerBook` in `journeys.mjs`), never from the seed: the ledger has drifted from `db/demo/data.ts` since a testnet reset.

## Driving conventions

- Start each journey in a fresh browser context: no cookies and no `eco:wallet`, with English pinned. `journeys.mjs` does this for you.
- Wait for hydration (`<main>` has a `__reactFiber…` key), not `load`/`networkidle`.
- Prefer ARIA roles and names, route paths, `data-crane`/`data-theme`. Treat quoted names as literal.
- WebAuthn (auth passkey and PRF wallet) runs through the real buttons with a CDP virtual authenticator in the same context.
- Mutations stay in the scratch D1 and are thrown away by `down`. Testnet sends are real and permanent, so the map only sends where a feature says so.

## Proof and skip reporting

- Capture the action and the resulting state: `*.aria.txt` plus `*.png` under `$EVIDENCE_DIR/<journey>/`, and `result.json`.
- Add a second, read-only view of side effects (`$V sql …` saved as `db-*.txt`, or the ledger tx/API response).
- A missing precondition is a FAIL with the precondition named, not a skip and not a weaker assertion.
- State stand-ins: the offline journey runs on `vp preview`, not the Cloudflare deploy.

## Feature entry contract

Each feature file starts with an H1 title and one paragraph describing the user-visible behavior. It then has exactly four H2s in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright` (or curl), `Gotchas`.

## Features

- [Sign in](./sign-in.md): password and passkey sign-in/up, sign out, server-side passkey rejections.
- [Account](./account.md): passkey list, add/remove (the last one stays), refusal while the user's own box is open, closing it, delete account.
- [Wallet](./wallet.md): PRF passkey wallet create/import/unlock.
- [Home and prefecture filter](./home.md): SSR and client `?pref=` filtering, the saved prefecture, `Area page`, `Give to several` ⛓ (totals).
- [Campaign page](./campaign.md): ledger stats, tabs, cranes tooltip → receipt ⛓.
- [Donation receipt](./receipt.md): `/tx/<hash>` and 404 for bad hashes ⛓.
- [Donation basket](./give.md): `/give` no-wallet state and selection (paying is a manual recipe).
- [Safety report](./anpi.md): signed report → QR → `/api/anpi` → `/anpi/<address>`.
- [Board](./board.md): signed posts, misinformation reports and staff review, `/board/<id>` with an in-browser signature check, opt-in `/board/author/<address>`.
- [Alerts](./news.md): `/news` per prefecture, live JMA refresh via `$V cron`.
- [Status](./status.md): `/status` after the health cron.
- [Agent](./agent.md): `/agent` question with tool steps; the tool-only fallback is verified, the model path (OpenRouter through AI Gateway, or Workers AI) is unverified.
- [Domain TOML](./toml.md): `/.well-known/xrp-ledger.toml`.
- [Theme](./theme.md): Light/Dark/System persistence, header (when the row fits) and drawer.
- [Language](./locale.md): browser-language restore and switcher, header (when the row fits) and drawer.
- [Matching gifts](./match.md): the `Matching gifts` card, its API and the sponsor form.
- [Thank-you cranes and refund bonus](./senbazuru.md): the verifier's crane for a box with a ledger-verified report (API, panel, refusal), the pre-deadline bonus state.
- [Monthly reminder](./reminder.md): `/give` reminder controls.
- [RLUSD gifts](./rlusd.md): currency choice and its disabled reason, RLUSD totals, CSV currency column ⛓.
- [Narrow screens](./overflow-360.md): no horizontal scroll at 360 px.
- [Offline pages](./offline.md): Service Worker pages and the offline forms (`offline-forms`) on `vp preview`.
- [Search and area pages](./search.md): `/search` for areas and boxes, `/area/<prefecture>`, people not searchable.
- [Transaction redesign surfaces](./tx-redesign.md): the board's phone layout and signature badge, the `/receive` amount QR, the `/pay` `Network fee`, issuer trust on `/relief`, the `/hanko` stamp book, voucher terms and `/vouchers/redeem`, and the issuer DID routes; by hand, the issuer VC route, the `/relief` layer steps, voucher redemption and take-back, and `/proxy` paper vouchers.

Also driven, without a feature file of their own: `passkey-funded` (a faucet-funded passkey wallet accepts a credential, cashes a bonus Check, makes Tickets and queues a relief claim offline; see [Wallet](./wallet.md)) and `offline-forms` (see [Offline pages](./offline.md)).

Not mapped: `/pay` → `/receive` offline payment end to end (it needs two wallets with Tickets on the same authenticator and a QR or paste hand-off; the screens' texts are a manual check in [offline.md](./offline.md)), prepaid channels (open, claim, the `eco:paychan-backup` line restored on `/pay`), the `/new` form beyond a title (the `account` journey opens a title-only box), `/proxy` (manual check in [tx-redesign.md](./tx-redesign.md)), the home page's disaster mode (`?mode=disaster`, or a severe alert), `/map`, `/disaster` (manual check in [news.md](./news.md)), `/contacts`, `/directory`, `/call` (P2P call room) and `/join` (the mobile entry path). `/hanko`, `/vouchers` and `/relief` are only opened read-only by `tx-redesign`; minting or updating a stamp (and its IPFS pin), issuing, allowing, redeeming and clawing back vouchers, and these relief features stay unmapped:

- `/relief` statute card (which statute covers each ward, resident report counts) and the household amounts.
- `/relief` evidence `Verify` items (PASS / DIVERGED) and the per-event `ECO_RISAI` credential.
- Returning an expired relief escrow, open to anyone (409 `not_expired` / `cancel_busy`).
- Per-donor held / paid out / returned RLUSD on `/relief` (`DonorFlowCard`, `ReliefStats`), computed from the ledger grants.
- Staff co-signing (`Waiting for a second signature (2 of 3)`, `POST /api/relief-cosign`): a `tec` result closes the request as failed and answers 409 `{ error: <tec code>, hash }`, and the card says `This request could not be signed. Reload the list and try again.` (`routes/api/relief-cosign.ts`, `src/relief/ui/ReliefCosign.tsx`).
- A claim refused as `not_claimable` reads `This escrow cannot be claimed now: it was already claimed, its deadline has passed, or the deadline is less than 10 seconds away, too close for the ledger to accept a claim in time.` (`src/relief/ui/reliefView.ts`).
- Voucher expiry lock and the take-back of unspent vouchers to the issuer account (manual check `voucher-redeem-approve` in [tx-redesign.md](./tx-redesign.md)).
- `tools/audit.ts`, the independent ledger audit of box totals and relief grants (a CLI, not a page).

Also not mapped, added this week: the `/relief` AI damage oracle card (`#oracle`; with no `AI` binding it reads `AI assessment unavailable: this deployment has no AI model to ask.`, `src/relief/ui/OracleCard.tsx`), the Verify panel's `AI damage oracle:` line (PASS / DIVERGED / NOT RECORDED, `src/relief/ui/EscrowMonitorTable.tsx`), `GET /api/relief-oracle` (`cache-control: public, max-age=15` on 200) and `GET /api/relief-receipts` with each escrow row's `Receipt` link, and the workers.dev host's 308 redirect to the first `AUTH_ORIGINS` origin (`middleware/00.canonical-host.ts`; production only, since localhost never ends in `.workers.dev`).

`overflow-360` loads the pages above (with `/search`, `/area/熊本県` and `/join`) at 360 px but checks nothing else. Add files when you verify them.
