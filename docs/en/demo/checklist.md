# Checklist before recording

> English translation of [checklist.md](../../demo/checklist.md). The Japanese file is the source; where they differ, it wins.

Before you run `tools/demo/record.ts` against production (testnet), check the items below from top to bottom. The script is in `docs/demo/script.md`.

## Recording order

Recording is split into sessions. Which scene comes from which session is in "How to record" in [script.md](script.md). `escrow`, `claim` and `expiry` pass along the claim code, so they are recorded in the same session. `anpi` writes a safety report, so it is recorded on a build of your own, not on production.

Use the commands in [script.md](script.md), under "How to record", in that order, then the audit, then assemble-v2. Which take records which scenes is in the table under [Scenes in script.md](script.md#scenes). Before re-recording the `escrow,refusal,claim,expiry` take, wait until the national share (180 seconds) has been returned by the cron (4 to 5 minutes after it was created), and check with `--preflight` that `hh-sato` has no open escrow.

- [ ] `staff.json` (staff sign-in) is still valid. Sign-in expires, so sign in again if it has.
- [ ] Issuing a credential ("1. Issue a credential") needs two `staff` / `admin` accounts belonging to different people. The testnet issuer is 2-of-3: the credential reaches the ledger only after a different staff member approves it under "Waiting for the second signature" on `/relief` (`src/relief/cosign.ts`; [architecture.md](../architecture.md#2-of-3-multisig-for-the-issuer)). For a household with no credential yet (`--credential-household`), the `credential` scene of `record.ts` presses "1." and waits up to 120 seconds for it to reach the ledger, so pass the second staff member's signed-in state with `--storage-state-2`; `record.ts` signs in as them and approves on camera (on a local instance, the seeded admin and organizer). If it is already issued, the scene sends nothing and only shows "issued"; pass `--credential-tx` the `CredentialCreate` hash of the one the two staff approved.
- [ ] To record `offline-claim`: before it, fewer than 3 proxy credentials (`ECO_DAIRI`) are valid across the issuer. At 3 of 3, `offline-claim` fails with 409 `proxy_limit`. `RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --reset-credentials` removes only expired ones, so if the limit is full, wait for the 24-hour expiry.
- [ ] Before the take that records `escrow`, check with `--preflight` that the state and prefectures' fund have enough RLUSD for one round (`--preflight` prints the amount). If not, the owner runs `--refill`.
- [ ] Before the take that records `anpi`, a build of your own is running (`vp run build`, then `vp preview`; `vp preview` needs a Cloudflare sign-in). Only a build has the Service Worker, so the development server cannot record the part with no signal. Pass its URL as `--url`.
- [ ] The `expiry` narration says "send with the button." If the cron returned the money first and the button could not be pressed, record again. The row shows "Returned to the donor (EscrowCancel)," so the screen is correct, but it does not match the narration.

## Accounts and money (testnet only)

- [ ] Translations generated: `vp run fbtee:all`. Without `src/translations/*.json`, `tools/*.ts` stops with `ERR_MODULE_NOT_FOUND` (`--preflight` does too).
- [ ] **Run `vpx tools/demo/record.ts --preflight` first** (read-only, sends nothing). It lists the items below. If anything fails (FAIL), it stops with exit code 1: production health and network (testnet); the demo accounts exist on the server; no escrow opened for `hh-sato`; the RLUSD balance of the 3 donor accounts and the amount needed for one round; the RLUSD `hh-sato` holds unclaimed; each household's credential status and the CredentialCreate hash to pass to `--credential-tx`; whether sign-in is needed (if so, whether the `--storage-state` session is still valid); and the deploy time.
- [ ] To check only the ledger, run `vpx tools/demo/relief-accounts.ts --status` (read-only, no seed needed). It prints the RLUSD of the 3 donor accounts and the amount needed, the number of open relief escrows and their deadlines, the state of the credentials (`ECO_RISAI` / `ECO_DAIRI`), and the remaining Tickets of the demo proxy. It exits with code 1 if anything is not ready. The function is in `src/demo/reliefReadiness.ts`, and the ledger items of `--preflight` use the same function.
- [ ] The offline claim scene (`offline-claim`) creates the proxy's Ticket with its own wallet, so the owner's `--tickets` is not needed. What it does need: the escrows that can be claimed still exist after `claim` (the state and prefectures' escrows are both created), and the same staff sign-in as "1. Issue a credential" (`--storage-state`). The WARN for `proxy Tickets` in `--status` does not affect this scene.
- [ ] If the balance is short (`RLUSD <donor>` is FAIL), the owner runs `RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --refill` (this sends to testnet. Only the owner holds the key). If it is still short, refill at tryrlusd.com. `--refill --dry-run` shows only the amounts.
- [ ] If escrows opened for `hh-sato` remain, return them with "Return all expired" on `/relief` (escrows before their deadline wait until the deadline).
- [ ] Production, where "1. Issue a credential" and "2. Set up escrow" need sign-in (`sign-in` is FAIL): from the repository root, run `vp exec playwright open --save-storage=tools/demo/out/staff.json <production URL>/login` (`staff.json` is generated, and `out/` is in .gitignore). Log in with the staff account (a second `staff` / `admin` person must also be able to open `/relief` to approve the credential), close the browser, and pass the same path to `--storage-state` when recording. Record the `credential` scene with the same session. To record the credential issue again, first look at what gets deleted with `RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --reset-credentials --dry-run`, then the owner runs it (it does not run while an escrow is open).

## Deploy

- [ ] Deployed commit: production does not return a version. `--preflight` prints the latest time from `wrangler deployments list`, and the number of commits since then in `pages/ routes/ src/ crons/ db/ middleware/` (this compares times, so it cannot identify the commit itself). Confirm with the owner which commit is used for recording, and record it.
- [ ] Every URL for the scenes returns 200: `/relief` `/board` `/c/amakusa-meals` `/agent` `/proxy` `/wallet` `/pay` `/receive` (`tools/demo/final-check.sh` uses the same list). The senbazuru appears on `/c/amakusa-meals`.
- [ ] The card headings on `/relief` run from "Layer 1 · Verified eligibility: which statute covers each ward" to "Layer 4 · Expiry and reversion: time-bound escrow monitor". A returned row shows "Returned to the donor (EscrowCancel)." The script assumes this screen. If it does not appear, this change is not deployed yet.
- [ ] `/board` has a [Demo] report with a location (the `prod-seed` data is on the live app. [data.md](data.md#demo-rows-on-the-live-app-prod-seed)).

## Browser

- [ ] Language: `record.ts` defaults to `--locale ja-JP` (`localStorage['fbtee:locale']` is also fixed to the same value). One video shows the screens in one language ([script.md](script.md)). To record the English screens, use `--locale en-US` and write to `film<N>-en`. Other-person devices (`device()`, used by `offline-claim` and `voucher`) always record in en-US, whatever `--locale` says. The server always renders in Japanese, so pages in other languages are hidden until the language switches (`pinLocale`. Recording shows a blank white page for a moment only).
- [ ] Notification permission: a new Playwright context has no permissions. No notification dialog appears, so nothing needs doing. When recording by hand, set it to "Block."
- [ ] Passkeys: `anpi`, `offline-claim` and `voucher` create wallets with a virtual passkey (CDP virtual authenticator). Creating a wallet is kept out of the recording, so the recovery words are never shown. Other scenes do not use it. Credentials, escrows, claims and returns are signed by the server's demo accounts.
- [ ] Screen: laid out at 1280x720, recorded at 1920x1080 (set by `record.ts`). Dark or light follows the OS setting, so do not change it during recording.

## Demo video v2 (`assemble-v2.ts`)

`vpx tools/demo/assemble-v2.ts --lang ja|en` writes `tools/demo/out/demo-v2.{ja,en}.mp4` and `.srt` (the narration needs `uvx` and ffmpeg). v2 reads the recordings listed in the table under [Scenes in script.md](script.md#scenes); the per-scene wording, cut points and transaction hashes are in the code. After re-recording `escrow,refusal,claim,expiry`, update the recordings and cut points of `06-escrow`, `07a-refusal`, `07-claim` and `08-expiry`, and the hashes in their pills and subtitles (`escrow`, `refusal`, `refusal:account` and `claim:api` in `hashes.json`). `refusal` sends an `EscrowFinish` with the claim code from a new wallet (funded by the testnet faucet, no credential) and shows on the explorer the transaction the ledger refused with `tecNO_PERMISSION` (sends to the ledger).

- [ ] In the `escrow,self-return` take, the `escrow` scene of the same run creates an escrow with a short deadline. To record `self-return` alone, first make sure an open escrow with a short deadline is on the ledger (an open or expired row in `/api/relief-ledger`; if there is none, create one with `sh tools/run.sh tools/demo/repeat-disaster.ts hh-tanaka` or similar, which sends to the ledger). `--escrow-tx <EscrowCreate hash>` picks the target. The scene creates a new passkey wallet, funds it from the testnet faucet (no sign-in), waits until the deadline + 20 seconds, then that wallet sends `EscrowCancel`. Record it inside the 60 seconds after the deadline, so the server's cron does not return it first.
- [ ] After re-recording `self-return`, replace the visitor address and the `EscrowCancel` hash (subtitle and pills) in the `08b-return` beat of `assemble-v2.ts` with `self-return:account` / `self-return` from `hashes.json`.
- [ ] `06b-repeat` is a card, not a recording; its `tecDUPLICATE` and top-up escrow hashes are written in the code. If you ran `repeat-disaster.ts` again, swap in the new hashes.
- [ ] The video ends with the closing card (`12-closing`: what the ledger enforces and what is left to operations), then a silent 4.5-second QR outro card (`13-outro`, v1's card from `wafu.ts`). The QR opens `/join` (the same check as "Right before the presentation" above).
- [ ] The finished length is within 5 minutes (300 seconds): `ffprobe -v error -show_entries format=duration -of csv=p=0 tools/demo/out/demo-v2.ja.mp4` (and the English file).

## After recording

- [ ] `hashes.json` in out/, written by record.ts, has no `error` in `report`.
- [ ] Each transaction hash opens in the explorer (`https://testnet.xrpl.org/transactions/<hash>`).
- [ ] For the next recording, return the RLUSD received with `--refill` to the donors.
- [ ] Watch the assembled video through, and check that no wallet recovery words are shown and that the screens are in one language.

## Right before the presentation (participants' `/join` and ledger audit)

- [ ] By the day before, the staff member who operates during the pitch (not the presenter) creates an account at `https://xrp.eco/signup` with a passkey on the device they will use, and gets `staff`. Passkeys are bound to the host, so an account made on another host does not work. One staff member is enough to create a grant escrow (unlike issuing a credential, it needs no second approval). Rehearse the steps below once, timed, the day before.
- [ ] Before the pitch, open `/relief` as that staff member, select the household "Sumida Household Model A" (`hh-sato`), leave "Lock for the full term (days)" unchecked and check "Pay again (this household already received a grant)". `hh-sato` holds an accepted eligibility credential for this disaster and has been paid before, so without the check the request is refused with `already_paid`. `hh-nguyen` cannot be used: its long-term grant from the international relief fund is still open, so it is refused with `already_open`.
- [ ] About 1 minute 20 seconds into the pitch, press the button that creates the grant escrows. Two escrows lock from their own accounts, national (180 s) and the prefectures' fund (120 s); the prefectures' share expires about 3 minutes 20 seconds in and the national share about 4 minutes 20 seconds in. The QR slide (`/join` step 4) starts about 3 minutes 27 seconds in (the per-slide times in `slides/slides.md`), so the share is returnable while it is shown. For one minute after a deadline, a participant can send `EscrowCancel` from their own wallet with "Return it with my wallet" (`/relief#monitor`); the cron returns whatever is still open after that. If the start runs late, create one more a minute later with "Pay again" still checked.
- [ ] Right before the presentation, run `vpx tools/audit.ts --out public/audit/report.json` and confirm the public audit report says `CLEAN` (read-only).
- [ ] On a real phone, go through the QR on the last slide, which opens `https://xrp.eco/join`, once in this order: create a passkey, receive test XRP, give to a donation box, then `/relief#monitor`.
