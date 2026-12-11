# Home and prefecture filter

The home page lists donation boxes with totals from the ledger index, and `?pref=<都道府県>` narrows the list on the server and on the client; a prefecture saved on the device narrows it after hydration.

## Sub-features

- `home-list` shows every seeded box (15) as `main a[href^="/c/"]` cards.
- `home-order`: the box list follows the hero directly; the `Why “xrpeco” (回向 · Ekō)` note comes after the list, then an `Ask the agent` card linking `/agent` (in disaster mode neither the hero nor the note shows; the agent card stays). Under the `Donation boxes` heading one line says organizers run the boxes from their own wallets and no one reviews a gift on its way, and links `Relief aid` to `/relief` (`pages/index.tsx`).
- `home-pref-ssr` returns only that prefecture's boxes in the server HTML of `/?pref=熊本県`.
- `home-pref-client` changes the list and the URL when the `Prefecture` combobox changes.
- `home-pref-saved` filters by the device's saved prefecture (`localStorage['eco:prefecture']`, `src/lib/usePrefecture.ts`) when the URL has no `?pref=`. The server HTML still lists every box; hydration narrows it. An IP guess (`/api/geo`) never hides boxes here.
- `home-area-link` shows an `Area page` link to `/area/<prefecture>` once a prefecture is chosen; see [search.md](./search.md).
- `home-basket` toggle button `Give to several` (shown when at least two relief boxes are listed, `aria-pressed`) adds an `Add to the basket` checkbox to each relief card and a sticky `<n> / <max> chosen` bar; its `Continue` link opens `/give?to=<id>,<id>`.
- `home-totals` shows `… XRP from … gifts to the boxes below` for the listed boxes.
- `home-empty` (not covered by a journey): a prefecture with no box, e.g. `/?pref=青森県` (none in the seed), reads `No donation boxes for this prefecture yet.` with `Show all prefectures` and `Open a donation box` (`/new`); with no boxes at all it reads `No donation boxes yet.` with `Open a donation box` only. By hand: open `/?pref=青森県` and press `Show all prefectures`. Result: every box is listed, the URL has no `pref=`, and the `Prefecture` combobox reads `All prefectures`.

## How to get to it (user POV)

- Header logo link `xrpeco` or nav `Home` → `/`.
- Combobox `Prefecture` (options `All prefectures`, `北海道` … `沖縄県`).
- A shared link such as `/?pref=熊本県`.

## Driving it with Playwright

Preconditions: `$V doctor` healthy, the ledger precondition, and `$V cron` in this run (the journey checks `home-totals`).

- **SSR filter.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" home-pref`. It fetches `/?pref=%E7%86%8A%E6%9C%AC%E7%9C%8C`. Result: the HTML links exactly the `熊本県` boxes of `campaigns` in `db/demo/data.ts` (`/c/amakusa-meals`, `/c/ashikita-roofs`, `/c/kumamoto-sonae` today).
- **Client filter.** The same journey opens that URL, sees one card per 熊本県 box, then selects `新潟県`. Result: the URL carries `pref=`, `/c/niigata-kerosene` appears and `/c/amakusa-meals` disappears.
- **Totals.** The Kumamoto view reads `<sum> XRP from <n> gifts to the boxes below`. The journey reads each 熊本県 box's `account_tx` from Clio and counts gifts as the app does (`toFlows`, then incoming after the box opened, `giftsSince` in `src/campaign/stats.ts`; an escrow is not a gift until it is finished). It needs the ledger indexed, so it FAILs without the ledger precondition and `$V cron`.
- **Basket (manual).** At `/`, press `Give to several`, tick `Add to the basket` on two `Donation box` cards (`Pledge box` cards have no checkbox; at most 8, `BATCH_MAX`). Result: the bar reads `2 / … chosen` and `Continue` links to `/give?to=<id>,<id>`.
- **DB check.** Run `$V sql "select id, prefecture from campaign order by prefecture"` and save it as `db-campaigns.txt`.

## Gotchas

- The list renders after hydration. A snapshot taken too early shows `progressbar "Loading…"` (it fades in after 200 ms, so a fast load may never show it; `pages/layout.tsx`).
- The dev server inlines a ~200 KB stylesheet into SSR HTML once CSS is compiled, so page sizes differ between the first and later requests. Compare links, not bytes.
- Card text includes `N days left`, which changes daily. Do not assert on it.
- The saved prefecture is applied only after hydration, so a fresh context (no `eco:prefecture`) shows every box; a context that chose one before keeps the filter on its next visit.
