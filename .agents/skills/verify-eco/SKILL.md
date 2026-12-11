---
name: verify-eco
description: Launch xrp.eco (Void pages router on Workers, D1, Better Auth, XRPL testnet PWA) in an isolated scratch copy, drive its web UI and HTTP API in headless Chromium or curl like a user, and capture proof (ARIA snapshot, screenshot, D1 rows, ledger tx). Use after changing pages/, src/, routes/, crons/ or db/, or whenever you must show that an xrp.eco feature actually works.
---

# Verify xrp.eco

Surface: a web UI (Void pages router, React 19, daisyUI) plus HTTP routes (`/api/*`, `/fate`, `/mcp`, `/.well-known/xrp-ledger.toml`), Better Auth at `/api/auth/*`, crons in `crons/`, a local D1 (SQLite under `.void/`), and the XRPL **testnet** for money. Everything goes through `$V`, run from the repo root:

```bash
V=.agents/skills/verify-eco/scripts/verify-eco.sh
```

## Isolation (read first)

- `up` never runs in the checkout. It copies the sources to `/tmp/eco-verify/<RUN_ID>/app` (APFS clone of `node_modules`), writes a throwaway `.env` (`XRPL_NETWORK=xrpl:testnet`, random `ECO_CHALLENGE_SECRET` and `BETTER_AUTH_SECRET`), copies only the checkout's `.void/seed-wallets.json`, then migrates and seeds an empty `.void/`.
- The same `.env` gets Cloudflare's always-pass Turnstile test pair (`TURNSTILE_SITE_KEY` and its secret, read from `TURNSTILE_TEST_KEYS` in `src/lib/turnstile.ts`). Dev falls back to that pair anyway; `preview` is a production build, which refuses every passkey sign-up (503) without keys and honors the test pair only on a local host (or with the E2E token header). The `/signup` button stays disabled until the widget's token arrives, so sign-up needs network access to `challenges.cloudflare.com`.
- Every run gets its own RUN_ID, port and data dir, so several instances can run side by side.
- **Never drive `http://localhost:5173`**: it is the integrator's own `vp dev` against the checkout's database. `up` never hands out 5173, and the Node helpers refuse it. Never drive an instance this skill did not start, and never `down` a RUN_ID you did not create.
- **Cloudflare credentials.** On this machine they live in `CLOUDFLARE_*` env vars, and by default the copy runs with those unset. `vp preview` cannot start without them, because it needs the remote Workers AI binding. Opt-in `VERIFY_CLOUDFLARE=1 $V preview` keeps the vars and copies `.void-wrangler.jsonc` (the account id) into the copy. **Cost:** any `/agent` question that reaches the model is a real call through that account's `AI` binding (AI Gateway to OpenRouter by default, or Workers AI). In practice no scratch instance reached the model: `/agent` answered with its tool-only fallback in dev, opt-in dev (`AI requires authentication. Run void account login`) and opt-in preview (`Binding AI needs to be run remotely`). Only Workers AI may go remote: the preview's local explorer (`$PREVIEW_URL/cdn-cgi/local/explorer/api/local/workers`) lists D1 `id: local`, KV `id: local`, R2 `default` and the Durable Object as local. Proven: an anpi row written through the opt-in preview (`rE8mPZKpuZ4U9AJUKmdin2Msdk5dC2bBEd`) was in the scratch sqlite, and a read-only query on production D1 returned 0 rows. Re-prove this whenever `.void-wrangler.jsonc` gains a `remote` flag. Never run `void deploy`, `void secret` or `--remote` from a copy.
- **App variables in the shell.** `up` drops only the `CLOUDFLARE_*` variables. Any app variable the calling shell exports (`RELIEF_DEMO_SEED`, `XRPL_FAUCET_SEED`, `PINATA_JWT`, …) reaches `vp dev` in the copy. On a machine whose shell loads the checkout's `.env`, a plain `up` therefore holds the shared testnet seeds: it served the relief issuer's signed VC, which needs `RELIEF_DEMO_SEED`. Treat every instance started from such a shell as able to send from the shared demo accounts. For an instance without them, start it as `env -u RELIEF_DEMO_SEED -u RLUSD_FAUCET_SEED … $V up`.

## Launch

```bash
$V up        # 3–4 min cold: copy, dev:setup (env:init, codegen = fbtee + void prepare + fate generate, art, demo:seed), vp dev on a free port
```

It prints `RUN_ID`, `BASE_URL` and `EVIDENCE_DIR`. Ready means usable: the log says `ready in`, `GET /login` is 200, D1 has seeded campaigns, and a real email sign-in as `organizer@xrp.eco` succeeds. The wait for `vp dev` is capped by `VERIFY_READY_TIMEOUT` (seconds, default 360). The D1 seed is deterministic; its contents are listed in `features/README.md`. If `up` fails it runs `down` itself and keeps the logs in `EVIDENCE_DIR`.

**One-time precondition per checkout (ledger journeys only):** campaign stats, cranes, receipts and `Gifts received`/`Paid out` come from the testnet ledger via `crons/ledger.ts`. The keys come from the checkout's `.void/seed-wallets.json`, and those accounts need real testnet tx. Run `vp run demo:seed:ledger` **once** in the checkout. It is testnet-only and not idempotent if interrupted: before you rerun it, check each wallet's `account_tx`. Then, in each run, call `$V cron` to fill `ledger_flow` (and `$V cron '*/5 * * * *' 600000` for `status`). `doctor` warns when the precondition is missing.

**Expected money figures come from the ledger, not the seed.** The testnet has been reset; re-seeding and later test gifts made it drift from `db/demo/data.ts` (`amakusa-meals` once held 7 gifts / 36 XRP and one 12 XRP payout, not the seed's 4 gifts / 45 XRP). `journeys.mjs` (`ledgerBook`) reads each box's full `account_tx` from Clio and counts it with the app's own rules: `toFlows` from `src/xrpl/ledger.ts`, gifts as in `giftsSince` (`src/campaign/stats.ts`, incoming after the box opened), paid out as every outgoing flow (`src/index/flows.ts`). Ad-hoc checks do the same; never assert a seed sum.

Production stand-in (offline/Service Worker journeys only): `VERIFY_CLOUDFLARE=1 $V preview` builds the same scratch copy (`vp run build`, ~20 s after `up`) and starts `vp preview` on a second free port (`PREVIEW_URL`) that shares the same `.void/` D1. Without the opt-in it refuses, because preview cannot start without the remote AI binding.

Relief sends (`/relief` steps, residence credentials): `VERIFY_RELIEF=1 $V up` copies `RELIEF_DEMO_SEED` (and `RLUSD_FAUCET_SEED`, if set) from the checkout's `.env` into the copy without printing them. Without it, and with no such variable in the calling shell (see Isolation), `/relief` only reads the ledger. Those seeds drive the shared testnet demo accounts that production also reads, so anything sent shows on the live `/relief` too, and production's every-minute cron may return an expired escrow before a local step does. Run one such instance at a time.

Canonical ledger URIs (`tools/demo/tx-videos.ts` takes): `VERIFY_PORT=58400 AUTH_ORIGINS=https://xrp.eco,http://localhost:58400 $V up` pins the port and passes `AUTH_ORIGINS` to `vp dev`; keep the local origin in the list, since passkeys then accept only listed origins.

## Doctor

```bash
$V doctor    # read-only; exit 0 = healthy
```

Checks: our dev process is alive; the port's listener has its cwd in our scratch copy; the checkout HEAD the copy was made from; global `vp` equals local `vite-plus`; `/login` is 200 logged out; seeded sign-in works and a signed-in `GET /login` is `302 /`; the D1 file is the scratch copy's (it prints campaign, anpi and `ledger_flow` counts); the sample ledger exists on testnet (WARN otherwise); `dev.log` has no server errors; the preview answers, if one was started. Run it first whenever anything looks off.

## Drive

Use `scripts/journeys.mjs`. It runs headless Chromium from the repo's `playwright` and drives the same buttons a user clicks:

Run it with Bun, not `vpx`/Node: it imports app modules (`db/demo/data.ts`, `src/xrpl/ledger.ts`) whose imports reach `.tsx` and a JSON import without `with { type: 'json' }` (`src/lib/localeSetup.ts`), which Node refuses (`ERR_IMPORT_ATTRIBUTE_MISSING`, `ERR_UNKNOWN_FILE_EXTENSION`).

```bash
eval "$($V env)"   # BASE_URL, PREVIEW_URL, EVIDENCE_DIR, APP, RUN_DIR
bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" home-pref campaign receipt
```

Feature recipes, with the journey names, live in `features/`. Read `features/README.md` first. Conventions every journey (and any ad-hoc driving) follows:

- **Wait for hydration, not `load`.** Dev compiles modules on first visit (10–60 s per page). `load` and `networkidle` are no signal because live streams (`/fate-live`, news) stay open. Wait until `<main>` carries a `__reactFiber…` key. Clicks before that are silently lost.
- **Pin English** with `localStorage['fbtee:locale'] = 'en-US'` before hydration. Otherwise the browser language wins after hydration (`ja-JP` → Japanese).
- **Viewport.** Playwright's default is 1280×720. The header shows `Theme` and the language switcher whenever its row fits them, measured in the browser (`useHeaderExtras` in `src/ui/Header.tsx`, `data-extras` on `<header>`): it depends on width and language, not a breakpoint. Otherwise they sit in the `Open menu` drawer (`src/ui/AppMenu.tsx`), whose theme options close the drawer when chosen. `journeys.mjs` uses `WIDE` (1536×900, English: fits) for the header path and `NARROW` (360×740: never fits) for the drawer.
- **Fresh context per journey**, which means no cookies and no `eco:wallet`. Signed in = the `Account menu` button is present. Signed out = the `Sign in` link.
- **WebAuthn works in a Playwright-launched Chromium** with a CDP virtual authenticator (`WebAuthn.addVirtualAuthenticator`, `hasPrf: true`, `ctap2`, `internal`). PRF returns 32 bytes on create and get (Chromium 159, verified), so both the auth passkey and the PRF wallet run through the real buttons. The authenticator dies with its CDP session, so a wallet made in one script cannot sign in another.
- Stable handles: route paths (`/`, `/?pref=熊本県`, `/c/<id>`, `/tx/<64 hex>`, `/give`, `/anpi`, `/anpi/<r…>`, `/news`, `/status`, `/agent`, `/wallet`, `/pay`, `/receive`, `/login`, `/signup`, `/search`, `/area/<prefecture>`, `/join`); ARIA names (`Account menu`, `Open menu`, `Theme`, `Change language`, `Prefecture`, `Search` (the search box), `Sign in` (the header link and the `/login` button; the `/login` heading reads the same, so match by role), `Sign in with a passkey`, `Create account with a passkey`, `Create wallet`, `I wrote it down`, `Show backup (asks for your passkey)`, `Sign with passkey` (on `/pay`), radios `Thousand cranes` / `Where the money went` / `Every transaction`, buttons `Safe` / `Evacuated` / `Needs help` (each signs a safety report at once)); data attributes `a[data-crane]` (its `title` is the tooltip) and `html[data-theme]`; storage keys `eco:wallet`, `eco:prefecture`, `fbtee:locale`, `eco:theme`.
- Seed accounts (passwords in `db/demo/data.ts`): `organizer@xrp.eco` (the Kumamoto, Shizuoka, Miyagi, Hokkaido and Hyogo boxes), `organizer2@xrp.eco` (Niigata, Ishikawa, Tokyo, Kochi, Osaka, Okinawa), `admin@xrp.eco` (`role: admin`). The seeded boxes hold XRP or escrows on testnet, so `Close this box` refuses them (`BOX_HOLDS_XRP` / `BOX_HAS_ESCROWS`); a journey that closes a box opens its own on an unfunded wallet first. `$V signin [email]` prints session cookies as a curl-only fallback. Say so if you use it.

## Evidence

Everything for a run goes under `EVIDENCE_DIR` = `/tmp/eco-verify-evidence/<RUN_ID>/<journey>/`. It lives outside the data dir and survives `down`. `journeys.mjs` writes `*.aria.txt`, `*.png` and `result.json` there. Proof standard:

- Exercise the real user path: browser actions, not `fetch('/fate')` or D1 writes. curl/fetch is fine only for what a client other than the UI really calls (`/.well-known/xrp-ledger.toml`, `/api/anpi`, `/api/health`), and for status codes (404, 302).
- Capture the action and the resulting state (ARIA snapshot + screenshot with the header visible), and reload or re-query to show the state persisted.
- Verify side effects in a second view and save them as `db-*.txt`: `$V sql "select …"` (SELECT/WITH only; tables `campaign`, `campaign_ledger`, `ledger_flow`, `anpi`, `news`, `post`, `user`, `session`, `passkey`; columns camelCase), and a ledger tx's own page or `account_tx` for money.
- No test-only endpoints, no mocks. `$V cron` calls Void's own dev trigger (`POST /__void/scheduled`), the same path a deployed cron takes. Name it in the report.

## Cleanup

```bash
$V down      # kills only the process groups up/preview started (+ any listener on their ports whose cwd is the scratch copy), deletes /tmp/eco-verify/<RUN_ID>, copies *.log into EVIDENCE_DIR
```

Run it after failed attempts too. It never kills by name and refuses to delete outside `/tmp/eco-verify/`. Afterwards, check that `EVIDENCE_DIR` still exists and that `lsof -nP -iTCP:<port> -sTCP:LISTEN` prints nothing.

## Helpers

| Command | Purpose |
|---|---|
| `$V up` / `$V down` | Start / tear down an isolated instance (evidence kept). |
| `$V doctor` | Read-only health check; exit 1 when unhealthy. |
| `$V cron ['<expr>'] [<ms>]` | Fire, once in dev, every cron whose `export const cron` equals `<expr>`, scheduled at `<ms>` (default now; default `<expr>` is `'*/2 * * * *'`). Which file and job runs at which minute is the table in [docs/maintenance.md](../../../docs/maintenance.md#定期実行-cronsts). |
| `$V smoke` | `GET` the main pages and APIs (all 200), `/api/agent-feed` stays `free-goodwill`, `POST /mcp` `tools/list` has `simulate_tx` and `batch_query`. |
| `VERIFY_CLOUDFLARE=1 $V preview` | Production build + `vp preview` of the same copy; prints `PREVIEW_URL`. |
| `$V sql "<SELECT>"` | Read-only query on the instance's D1. |
| `$V signin [email] [password]` | Real sign-in request; prints `name=value` cookies (default `organizer@xrp.eco`). |
| `$V env` | `export` line for `RUN_ID`, `RUN_DIR`, `APP`, `BASE_URL`, `PREVIEW_URL`, `EVIDENCE_DIR`. |
| `bun …/scripts/journeys.mjs <URL> <EVIDENCE_DIR> <journey…>` | Browser/HTTP journeys from `features/` (the list is in the script's header, including `search`, `offline-forms` and `passkey-funded`); PASS/FAIL per journey, exit 0 = all pass. |
| `node …/scripts/wallet-prf.mjs <URL> [--import <seed>] [--out <dir>]` | Create (or import a seed such as `kenji` from `$APP/.void/seed-wallets.json`) a PRF wallet via the virtual authenticator, then unlock it again. |
| `bun …/scripts/passkey-ceremony.mjs <URL> [email] [password]` | Server-side passkey checks with a software authenticator: register, sign in, forged signature, wrong origin, replay, passkey sign-up without a Turnstile token (403 `TURNSTILE_REQUIRED`) and with the test token, duplicate email, HTTP email sign-up (403 `EMAIL_SIGN_UP_DISABLED`). |

## Known limits

- `up` copies the working tree, uncommitted changes included. Rerun `up` after editing sources.
- The offline journey runs on `vp preview`, a local stand-in for production. It does not prove the Cloudflare deploy's headers, caching or the real `xrp.eco` origin.
- Verified on macOS only (APFS clone, `lsof`, `perl` setsid). On Linux `cp -c` falls back to a full `node_modules` copy.
