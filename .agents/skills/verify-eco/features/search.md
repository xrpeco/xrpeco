# Search and area pages

`/search` finds donation boxes, prefectures, verified shops and listed places by name, place or r-address, and never a person; each prefecture has an area page `/area/<prefecture>` with its boxes, alerts and posts.

## Sub-features

- `search-query` (`pages/search.tsx`, `routes/api/search.ts`): the search box (`Search`) follows the URL `?q=` once typing pauses (300 ms). Results are a list `Search results`: `Area` rows (prefectures whose name starts with the text) linking to `/area/<prefecture>`, `Donation box` rows (title or place containing the text, or in a matching prefecture; newest 20), and listed places. An empty query shows the `Areas` card with all 47 prefectures.
- `search-address`: an r-address returns the box with that account, plus any listed place whose XRP address equals it, else the account only if the ledger says it chose to be public (a domain that names it back, or a box's accepted shop credential), shown as `Verified`. A donor's or anyone else's address gives `Nothing found. … people are never searchable.`
- `area-page` (`pages/area/[pref].tsx`, `[pref].server.ts`): the prefecture's newest 24 boxes (`BOXES_MAX`; `/c/<id>` links with their totals), up to 5 alerts with severity above 0 for this prefecture or nationwide, a `Quakes and warnings` card (JMA warnings and P2PQuake quakes), `Verified shops`, and `NEED` / `OFFER` / `INFO` posts under the heading `Board` (never safety reports), with links to `/disaster`, `/news`, `/board`, `/map` and home for that prefecture. A name that is not a prefecture is 404.

## How to get to it (user POV)

- Nav `Give` → `Search & areas` (header menu, `Open menu` drawer and footer; `src/ui/nav.tsx`, where `Give & spend` → `/directory` sits beside it), or the URL directly; the area page links back to `/search`.
- Home with a prefecture chosen → `Area page`.

## Driving it with Playwright

Preconditions: `$V doctor` healthy. The donor check reads the testnet ledger (domain and credentials), so it needs network.

- **Run.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" search`. It types `熊本` into `Search`. Result: `Search results` has the link `熊本県` and a link to every 熊本県 box in `db/demo/data.ts` (`kumamoto.png`). Clicking `熊本県` opens `/area/熊本県` with the same box links (`area.png`). `GET /area/熊本県` is 200 and `/area/xyz` is 404.
- **People stay out.** The journey searches the address of a seed donor (`donations[0].from`, `kenji`). Result: `/api/search?q=<address>` returns `results: []`, and the page shows `… people are never searchable.` (`donor.png`).

## Gotchas

- A 200 from `/api/search` carries `cache-control: public, max-age=60`; a refused query (400) carries none, because a route middleware adds the header after the handler only on success (`routes/api/search.ts`). An account lookup is cached for 10 minutes in the Workers cache, so a change on the ledger shows up late.
- A failed credential read is not cached, so a donor search during a testnet outage may still return nothing for the wrong reason; check `result.json` and the dev log.
- Prefecture names are data, so they stay Japanese in every locale; match them literally.
- `/api/search` takes the `RATE_READ` bucket (600/min per IP); an r-address query takes `RATE_WRITE` (60/min) (`middleware/03.limits.ts`). A 429 shows `Too many searches. Wait a minute and try again.` with a `Retry` button, and the page does not retry on its own.
