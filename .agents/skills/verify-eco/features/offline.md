# Offline pages (Service Worker)

The Service Worker caches the tool pages in `src/lib/offlinePaths.ts` (`tools` cache, NetworkFirst with a 4 s timeout; fetched at install into `tools-next` and moved into `tools` when the worker activates, so a waiting worker leaves `tools` untouched), so they open with no network, and keeps any page opened online in the last 24 h (`pages` cache), so the saved home renders offline too. This journey checks `/pay`, `/receive`, `/anpi` and `/wallet`. The header then shows `Offline`, or `Offline · saved <when>` on a saved copy.

## Sub-features

- `offline-open` lets `/pay`, `/receive`, `/anpi`, `/wallet` render offline after one online visit.
- `offline-waiting`: the header shows `<n> waiting` (aria-label `<n> waiting to send`) for signed payments and safety, board and proxy reports not yet sent, linking to `/receive`, `/anpi`, `/proxy` or `/board` (`src/ui/Header.tsx`, `src/lib/useWaiting.ts`). A failed POST to `/api/anpi`, `/api/posts` or `/api/proxy-anpi` is queued by the worker (`eco-reports`, 7 days; photo posts excluded) and sent when signal returns. Offline, `/news`, `/board` and `/contacts` show `No connection. This is the copy saved on this device at <time>` (`src/ui/SavedCopyNote.tsx`). Not asserted by a journey.
- `offline-badge` shows the header badge `Offline` when `navigator.onLine` is false, and `Offline · saved <when>` (for example `Offline · saved 3 hr. ago`) when the page on screen is a saved copy (`src/ui/Header.tsx`). The badge's text has no space before `·` (the gap is CSS), so match it with `/^Offline(\s|·|$)/`.
- `offline-other`: a page with no saved copy (never opened online in the last 24 h; for example `/c/<id>` in a fresh context) gets `public/offline.html` ("圏外です…" and "You are offline", plus the browser's language for Chinese, Korean or Vietnamese), which links every page in `OFFLINE_PATHS`. A page opened online within 24 h comes from the `pages` cache instead (`src/sw.ts`): the saved home renders offline with its box links and the `Offline · saved <when>` badge.
- `offline-forms`: offline, the saved home renders with the badge and a never-saved box page gets `public/offline.html` linking every `OFFLINE_PATHS` page; `/login` and `/new` disable their submit button with the reason (`You are offline. Signing in needs a connection.`, `You are offline. Opening a donation box needs a connection.`) and enable it again when the signal returns. Checked in both en and ja.
- `offline-pay-receive` (not covered by a journey; the payment end to end needs two wallets with Tickets, see [README.md](./README.md)): `/pay`'s steps end with `Sent when either of you is back online`, and a wallet with no offline payments left sees `No offline payments left. While you have signal, add more under “Get ready for no signal”.` (`pages/pay.tsx`). `/receive` refuses a scanned code with `You already scanned this code, or the payer already used this offline payment for another code. Do not accept it.` (the same code again, or another code on the same Ticket) or `This payment was not prepared for use without signal. Ask the payer to sign it again on their Pay page.`; one that bounces later reads `The ledger refused it. The amount did not move.` with the engine code, for payments and relayed claims alike. A wallet not yet on the ledger is warned that its first payment must be at least 1 XRP and that a smaller offline payment fails and still uses up one of the sender's offline payments (`pages/receive.tsx`). By hand: create a wallet and open `/pay`; the steps and the `No offline payments left…` alert show before `Add 5 payments`.

## How to get to it (user POV)

- Open the app once with signal, then lose signal and open `Pay` / `Receive` / `Safety check` / `Wallet` from the nav, or the home-screen shortcuts 払う / 安否 / 速報 / 受け取る (`/pay`, `/anpi`, `/news`, `/receive`; `public/manifest.webmanifest`). The 寄付 shortcut (`/give`) is not an offline path.

## Driving it with Playwright

Preconditions: `VERIFY_CLOUDFLARE=1 $V preview` printed `PREVIEW_URL` (the Service Worker exists only in a build; `vp dev` has none), and `$V doctor` shows the preview answering.

- **Offline.** Run `… journeys.mjs "$PREVIEW_URL" "$EVIDENCE_DIR" offline`. It opens `/pay`, waits for `navigator.serviceWorker.ready`, reloads, calls `context.setOffline(true)`, then navigates to each of the 4 paths. Result: every response has `fromServiceWorker() === true`, and each page shows the `Offline` badge and non-empty `main` (`pay.aria.txt` …).
- **Not precached.** The same journey opens `/c/amakusa-meals` offline and records what renders (`not-precached.png`).
- **Offline forms.** Run `… journeys.mjs "$PREVIEW_URL" "$EVIDENCE_DIR" offline-forms`. It takes the link list from `OFFLINE_PATHS` itself, opens `/` offline and then `/c/amakusa-meals` (never saved), signs in as `organizer@xrp.eco` and creates a wallet for `/new`. Result: `en-home-offline`, `en-offline-html`, `en-login-offline`, `en-new-offline` and the same in `ja`; a saved page missing from `offline.html` fails the journey after the form checks.

## Gotchas

- `vp preview` is a local stand-in for production. It proves the Service Worker and caching logic, not Cloudflare's headers, the real origin or the install prompt.
- Use full navigations (`page.goto`). The app's client-side navigation fetches with `X-VoidPages` and fails offline by design; `OfflineLink` falls back to a document load.
- `setOffline` must be set on the context after the Service Worker controls the page, or the first offline load misses the cache.
- `/receive` without a wallet renders the `Receive` heading (`h1`), "Create a wallet to get an address." and a `Create a wallet` link; the journey records `main` text for every path, so either can be asserted.
- The SW `tools` cache holds all 10 `OFFLINE_PATHS` (`src/lib/offlinePaths.ts`: `/pay`, `/receive`, `/anpi`, `/proxy`, `/wallet`, `/map`, `/board`, `/contacts`, `/disaster`, `/news`; seen in `caches.open('tools')`). The `offline` journey opens only the 4 payment and safety paths.
