# Status page

`/status` shows the latest health check and the last 24 hours. `crons/_health.ts` writes the history to KV every 10 minutes (run by `crons/periodic.ts`).

## Sub-features

- `status-latest` shows `Latest check` followed by `up <UTC time>` (or `degraded`, which still returns 200 and lists the warnings in an alert).
- `status-history` shows `Last 24 hours <n>%` with an `img` named `Health history, oldest first`.
- `status-live` links `/api/health` for a live check.
- `status-audit`: the `Check it yourself` card shows the published audit verdict badge, `Last published check: …`, and links to `report.json` and its signature.

## How to get to it (user POV)

- Footer link `Status` → `/status`.

## Driving it with Playwright

Preconditions: `$V doctor` healthy; `$V cron '*/5 * * * *' 600000` ran in this run (it returns `{"ok":true}`). The time is 00:10 UTC, a minute on which the periodic cron runs the health check.

- **Without a check.** On a fresh instance, before the cron, `main` reads `No health checks recorded yet.`
- **After the cron.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" status`. Result: `Latest check up …` (or `degraded …`) and `1 check, every 10 minutes` on a fresh KV, with `GET /api/health` returning 200 (503 while the ledger is unreachable or stale; the page then shows `down`). The journey also waits for the `Check it yourself` heading and `Last published check`.

## Gotchas

- In dev, schedules never fire on their own. Without `$V cron '*/5 * * * *' 600000` the page stays empty. That empty state is correct, not a failure of the page. Without the time argument the health check runs only when the current minute is a multiple of 10.
- `$V cron '*/5 * * * *' 600000` also fires `crons/_quake.ts` and `crons/_news.ts`. The quake job reads the live P2P地震情報 feed (`api.p2pquake.net`), and if a real quake of 震度 6弱 or above hit a waiting SONAE box's prefecture after the box opened, it releases that box (publishes the escrow fulfillment, which cannot be undone). A released box stays released and changes later SONAE results.
- The health check calls the public testnet RPC, so a testnet outage shows as `down`, which is also correct.
- `degraded` (HTTP 200) comes from a failed binding, a low faucet, a lost or paid chat model, a high relay budget, or changed ledger rules (`reserve_changed`, `amendment_missing:<name>`, `validators_set_aside`, `offline_fee_near` when the base fee reaches half of `OFFLINE_FEE`; `src/ops/healthReport.ts`, `src/xrpl/ledgerRules.ts`), which can happen in dev. It is not a failure of the page.
