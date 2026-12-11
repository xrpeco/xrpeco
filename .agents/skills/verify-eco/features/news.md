# Alerts (news)

`/news` lists official JMA warnings, earthquake, tsunami and volcano information and FDMA (消防庁) damage reports for a prefecture, grouped by severity. FDMA items always sit under Information, read `消防庁 災害情報一覧` and link the FDMA list page; one that names no prefecture shows in every prefecture's view (`src/news/feeds.ts` `parseFdmaRss`, `routes/api/news.ts`). `crons/_news.ts` refreshes them on every run of `crons/periodic.ts` (`*/5 * * * *`, every 5 minutes in production).

## Sub-features

- `news-list` groups items under `<count> Emergency`, `<count> Warnings` and `<count> Information` (an empty group is hidden). Each `li` has a `time`, a title heading, a summary, up to 8 prefecture badges (then `+N`), and an `Official source` link. With no items it says `No warnings or notable earthquakes in the last 30 days.`; a failed fetch says `Alerts could not be loaded. Check the official pages below.`
- `news-pref` filters with the combobox `Prefecture` (`All of Japan` + 47). The choice comes from `?pref=` > saved choice > the `/api/geo` IP guess.
- `news-cron` lets the dev trigger `$V cron '*/5 * * * *'` fetch the live feeds (four JMA, one FDMA RSS, `crons/_news.ts` `FEEDS`) into the `news` table.
- `news-push` shows the `Notifications` card, with the buttons `Notify me for <prefecture>` (or `Notify me for all of Japan`) and `Stop notifications`, only when the browser supports push and `VAPID_PUBLIC_KEY` is set. `verify-eco.sh up` writes a throwaway VAPID pair, so the card shows; subscribing needs a registered service worker (a production build, `$V preview`) and a real push service, so it is not covered.
- `disaster-page` (not covered by a journey): `/disaster` (`Disaster` → `Disaster info`) shows the saved prefecture's report, `東京都` when none is saved (`pages/disaster.tsx`). The count badge next to `Tsunami forecasts` counts the areas of the newest P2P bulletin only and is absent when that bulletin lifted the forecast; the list below still shows recent bulletins (`activeTsunamiAreas` in `src/disaster/reportView.ts`). The `Official information` card links `Disaster management information (bousai.go.jp)` to `https://www.bousai.go.jp/`. By hand: open `/disaster` and check that link; the tsunami badge depends on live P2P data, and its rule is unit-tested (`src/disaster/__tests__/reportView.test.ts`).

## How to get to it (user POV)

- `Disaster` → `Alerts` (header menu, `Open menu` drawer or footer) → `/news`. A prefecture choice is written to `?pref=` (a history entry, so Back restores it) and to `localStorage` `eco:prefecture`.
- `/news?pref=新潟県` from a shared link.

## Driving it with Playwright

Preconditions: `$V doctor` healthy. The seed gives 7 rows (`$V sql "select count(*) from news"`).

- **Refresh.** Run `$V cron '*/5 * * * *'` → `{"ok":true}`. Result: the `news` count grows (for example 7 → 73) because the live JMA and FDMA feeds were read. Save the before/after counts as `db-news.txt`.
- **Filtered list.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" news`. It opens `/news?pref=新潟県`. Result: at least one item mentions `新潟県` (the seeded landslide alert).
- **All of Japan.** The same journey selects `All of Japan`. Result: more items than the Niigata view.

## Gotchas

- Without `?pref=`, the page asks `/api/geo` for an IP guess (Tokyo on this Mac). The default view differs by machine, so always pass `?pref=`.
- The cron reads the live JMA and FDMA feeds, so counts after the refresh vary by day. The local seed has no FDMA rows; `select count(*) from news where kind='damage'` is 0 before the cron and can stay 0 when FDMA listed nothing in the last 30 days. Assert on growth, not exact numbers.
- The seeded critical rows are marked notified, so no Web Push is sent. With no VAPID keys the cron sends nothing anyway.
- The seeded alerts are fixed fixtures dated 2026-11-20/21 (`src/news/__tests__/fixtures/`). `/api/news` has no age limit (`routes/api/news.ts`: newer than `since`, severity above 0, the prefecture or whole-country rows, newest 200), but the news cron deletes rows older than 30 days (`KEEP_MS` in `crons/_news.ts`) on any run where at least one feed returned new data. So from about 2026-12-20 a `$V cron '*/5 * * * *'` removes the seeded Niigata alert and the journey FAILs on `新潟県`. Refresh the fixtures then; do not drop the assertion.
- If every feed answers unchanged (304), the cron returns early and neither adds nor deletes rows, so only the first refresh is sure to grow the count.
- Each page load and each prefecture switch opens `/api/news-live` again, one GET and one POST, both in `RATE_WRITE` (60/min per IP). Running the journey many times in a row can return 429 `rate_limited`. The stream fails quietly, so the list still renders and the journey still passes, but live refresh stops.
