# Owner steps (run in order from the top)

> English translation of [owner-steps.md](../../demo/owner-steps.md). The Japanese file is the source; where they differ, it wins.

Before launch, this lists the steps only the owner can do, in the order to run them. For the reasons and details, it points to existing documents and does not copy them here.

- Checks before deploy and rebuilding the ledger index: "Checks before deploy" in [maintenance.md](../maintenance.md). Check secrets, migrations and the index with `vp exec void db status` and `vp exec void secret list`.
- Checks before recording (accounts, money, browser): [checklist.md](checklist.md)
- Script: [script.md](script.md)

Each step lists the command, the **estimated time**, how to **undo** it, and how to **check** it, in that order. A time is marked "measured" only if it was measured by running part of this step. Otherwise it is "not measured." The owner decides when to send money, deploy, or register secrets. Read-only steps say so.

## 0. Prepare (read-only, no deploy)

Complete steps 1 to 4 of "Checks before deploy" in `maintenance.md`. `git status` is clean and the commit matches main. Then run `vp install && vp run codegen`, `vp check`, `vp test`, `vp build`, `vp exec void account login`, `vp exec void db status`, and `vp exec void secret list`.

- Estimate: `vp check` and `vp build` take about a minute (measured). `vp test` takes a few minutes (note in `final-check.sh`).
- Undo: not needed (nothing changes).
- Check: the unapplied migrations listed under `pending` in `db status` match the ones you decided to apply before launch.

## 1. Register the secret `MATCH_SECRET`

> Note: in production, `alchemy.run.ts` (`xrpeco-infra`) manages `MATCH_SECRET` and syncs it via `vp run secrets:sync` ([maintenance.md](../maintenance.md#resources-void-does-not-create-and-production-secrets-alchemy)). Run this manual command only in environments that do not use `xrpeco-infra`.

```sh
openssl rand -hex 32 | tr -d '\n' | vp exec void secret put MATCH_SECRET
```

- Estimate: a few seconds (not measured). Do not show the value on screen or share it with anyone.
- Undo: `vp exec void secret delete MATCH_SECRET` stops it (only matching donations stop. See "Stop a feature" in [maintenance.md](../maintenance.md)). **Do not replace it after any donation has been deposited.** A deposit made before the change cannot be opened and returns to the sponsor after its deadline.
- Check: the name appears in `vp exec void secret list` (the value does not). Check again after deploy, in step 2.

## 2. Deploy and migrate

```sh
vp run deploy
```

`void deploy` applies the migrations that are not applied yet. **Before applying them, it saves a restore point and prints it, so note the `void db restore` command it shows.**

- Estimate: a few minutes (not measured).
- Undo: restore the restore point (the command you noted. See "Restore D1" in [maintenance.md](../maintenance.md). **Writes made after the restore are lost.**) To roll back only the code, check out the previous commit and run `vp run deploy`.
- Check: `vp exec void db status` shows no `pending`. `/api/match?campaign=<box id>` returns `configured: true`, and `/status` shows no problems.
- Check (unique violation for matching): on the production D1, a used donation is refused with `UNIQUE constraint failed`. Prepare 2 sponsor slots. Send `POST /api/match` twice for the same donation, to different slots. The second request must return 409 `already_matched`, not 503 `unavailable`. If it returns 503, change the message that `isUniqueViolation` in `routes/api/match.ts` checks for so it matches the actual D1 message.

## 3. Reindex the ledger

Run this once after deploy. The fix that stops counting account-opening deposits as donations only applies to transactions read from now on, so this makes the system read them again.

```sh
vp exec void db execute --remote --file tools/reindex-ledger.sql
```

(Add `--yes` to skip the confirmation prompt.)

- Estimate: running the file takes a few seconds. Re-reading happens in `crons/ledger.ts` every 2 minutes, up to about 40 requests per run (an idle box costs one request), so the time depends on the number of boxes (not measured). Until it catches up, totals and the crane count appear low.
- Undo: not needed. Running it again rebuilds the same table by re-reading (only the index is deleted. Ledger transactions are not).
- Check: `vp exec void db execute --remote "SELECT COUNT(*) FROM campaign_ledger WHERE indexedLedger = 0"` returns 0. For one box, the total on screen matches the deposits in the explorer, minus the account-opening deposit. See "Rebuild the ledger index" in maintenance.md.

## 4. Refill RLUSD (sends to testnet)

```sh
vpx tools/demo/relief-accounts.ts --refill --dry-run
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --refill
```

Check the amounts and transactions with the dry run, then run it for real. This returns the RLUSD that the demo households received to the original donors.

- Estimate: the dry run takes a few seconds (measured). The real run depends on the number of transactions (not measured).
- Undo: there is no undo. It sends only RLUSD between the demo accounts. If it is short, refill at tryrlusd.com ([checklist.md](checklist.md)).
- Check: in step 7, `--status` shows no FAIL for `RLUSD <donor>`.

## 5. Proxy Tickets (sends to testnet)

The offline scene (`offline-claim`) in `record.ts` creates the proxy's Ticket with its own wallet. (It funds a new passkey account for the proxy role from the faucet and reserves through `/pay`.) So **this step is not needed.** The `--tickets` in this step only adds Tickets to the server's demo proxy (`proxy Tickets` in `relief-accounts.ts --status`). A WARN for `proxy Tickets` in `--status` does not stop recording.

```sh
vpx tools/demo/relief-accounts.ts --tickets N --dry-run
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --tickets N
```

Check the current Ticket count and reserve (0.2 XRP × N) that the dry run shows, then run it. Set N to the number of re-recordings plus a little extra (one recording uses one Ticket). If the proxy's balance is short, the real run stops.

- Estimate: the dry run takes a few seconds (measured). The real run is one transaction (not measured).
- Undo: there is no undo for `--tickets`. An unused Ticket returns its reserve when you use it up with `AccountSet` one at a time. This is the same form as the transaction that disables an offline QR. See [transactions.md](../transactions.md).
- Check: the count printed at the end of the real run matches `proxy Tickets` in `--status` in step 7 (the same `TicketCount`).

## 6. Reset credentials (only when needed)

The issuer is 2-of-3, so issuing again after recording needs two `staff` / `admin` accounts belonging to different people: the first presses "1.", the second approves under "Waiting for the second signature" on `/relief` ([checklist.md](checklist.md)). `--reset-credentials` itself needs no human approval, because the testnet demo keys sign for both.

Only if you want to record "1. Issue a credential" again. If an open relief escrow exists, the run stops. Claim or return it first.

```sh
vpx tools/demo/relief-accounts.ts --reset-credentials --dry-run
RELIEF_DEMO_SEED=… vpx tools/demo/relief-accounts.ts --reset-credentials
```

- Estimate: the dry run takes a few seconds. The real run depends on the number of credentials removed (not measured).
- Undo: a removed credential is issued again in the recording of "Issue a credential." There is no command to restore it.
- Check: in step 7, `--status` shows the credential column in the state you want to record (see [checklist.md](checklist.md) for how to read it).

## 7. Confirm there are no FAILs (read-only)

```sh
vpx tools/demo/relief-accounts.ts --status
vpx tools/demo/record.ts --preflight
```

- Estimate: each takes tens of seconds (not measured).
- Undo: not needed.
- Check: both exit with code 0, and there are no FAILs. If a FAIL appears, go back to the step for that item (usually 4 to 6). For how to read the output, see [checklist.md](checklist.md). Without `translations`, `tools/*.ts` stops, so run `vp run fbtee:all` first.

## 8. Record

```sh
vpx tools/demo/record.ts --out tools/demo/out/film<N> --storage-state tools/demo/out/staff.json --scenes <scenes>
vpx tools/demo/record.ts --url <URL of your build> --out tools/demo/out/film<N> --scenes anpi
vpx tools/audit.ts --out public/audit/report.json
# For English, record the same scenes with --locale en-US into film<N>-en
```

Which take records which scenes is in the table under [Scenes in script.md](script.md#scenes). `record.ts` sends to production (testnet) from the server's demo accounts. Only `anpi`, the safety check, is recorded on a build of your own, not on production. For how the runs are split and the wait times, see "How to record" in [script.md](script.md). When "1. Issue a credential" and "2. Set up escrow" need sign-in on production, pass the staff account's `--storage-state`. For the take that issues a new credential, pass the signed-in state of the second staff member who approves as `--storage-state-2`. When the household already holds the credential there is no approval to film: pass the CredentialCreate hash that `--preflight` prints as `--credential-tx`, and the take shows the issued credential. For narrowing scenes with `--scenes`, see [checklist.md](checklist.md) and the header comment of `record.ts`.

For each beat, `assemble-v2.ts` uses the recording its `clip.file` in `beatsJa` / `beatsEn` names (the beat-to-run table is in [script.md](script.md)). Building is step 8b.

- Estimate: recording takes about as long as the script (not measured). `assemble-v2.ts` needs ffmpeg.
- Undo: to record again, redo step 4 (RLUSD), and step 6 (credentials) if needed, before recording. `out/` is in .gitignore, so deleting it does no harm.
- Check: `hashes.json` has no `error` in `report`. Each transaction hash opens at `https://testnet.xrpl.org/transactions/<hash>` (see "After recording" in [checklist.md](checklist.md)).

### 8b. Build demo video v2

```sh
# For the escrow,self-return take, see the Scenes table in script.md (English: --locale en-US into -en)
vpx tools/demo/assemble-v2.ts --lang ja
vpx tools/demo/assemble-v2.ts --lang en
```

`self-return` needs an open escrow with a short deadline on the ledger (the `escrow` scene of the same run creates it; to record `self-return` alone, create one with `sh tools/run.sh tools/demo/repeat-disaster.ts hh-tanaka` or similar, which sends to the ledger). It funds a visitor's passkey wallet from the faucet and sends `EscrowCancel` at the deadline + 20 seconds, so record it before the cron returns the escrow (inside the 60 seconds after the deadline). `--escrow-tx` picks the target. The transaction hashes and addresses of the `08b-return` and `06b-repeat` beats are written in `assemble-v2.ts`, so update them after re-recording. `demo-v2.{ja,en}.mp4` ends with the closing card `12-closing`, then the silent QR outro card `13-outro`.

- Estimate: `self-return` includes the wait for the deadline (not measured). `assemble-v2.ts` needs ffmpeg and `uvx`.
- Undo: `out/` is in .gitignore, so deleting it is harmless. The `EscrowCancel` that `self-return` sent cannot be undone.
- Check: `ffprobe` shows `demo-v2.{ja,en}.mp4` within 300 seconds, and the `08b-return` transaction is `tesSUCCESS` at `https://testnet.xrpl.org/transactions/<hash>` ("Demo video v2" in [checklist.md](checklist.md)).

## 9. Last check before launch (read-only)

```sh
tools/demo/final-check.sh
```

This puts `vp check`, `vp test`, `docs:paths`, `record.ts --preflight`, production `/api/health`, and 8 pages into one table. If the deploy target is different, use `BASE=https://… tools/demo/final-check.sh`.

- Estimate: a few minutes (`vp test` is slow).
- Undo: not needed (nothing is sent and nothing is deployed).
- Check: 0 FAILs (exit code 0).
