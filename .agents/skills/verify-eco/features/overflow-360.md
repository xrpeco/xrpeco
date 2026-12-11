# Narrow screens (360 px)

At 360 px wide (small Android phones), no page scrolls sideways. Wide content such as the hanko fold strip and the relief tables scrolls inside its own frame.

## Sub-features

- `overflow-pages`: the pages in `navPaths()` in `journeys.mjs` (every page the menu and footer link to, `/relief`, `/vouchers`, `/call` and `/privacy` included, plus `/login`, `/signup`, `/search`, `/area/熊本県`, `/join`, `/anpi/<address>`, `/c/amakusa-meals` and the seed payout's `/tx/<hash>`, its hash read from the ledger) keep `document.documentElement.scrollWidth <= 360`. `/new` and `/account` need a signed-in context and are not swept; `/login` covers their signed-out redirect.

## How to get to it (user POV)

- Any page on a 360 × 740 phone.

## Driving it with Playwright

Preconditions: `$V doctor` healthy; the ledger precondition (so the campaign page has its real content).

- **Sweep.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" overflow-360`. Result: PASS, or FAIL listing `{ path, width }` plus a screenshot per offending page, and `{ path, error }` for a page that never hydrated. Both lists are also in `widths.json`; one stuck page does not stop the sweep.

## Gotchas

- Measure after hydration plus a short settle. Late content (maps, charts, the ledger table) is what overflows.
- `/map` and `/disaster` load map tiles from GSI. Offline or slow tiles change the layout, not the width.
- The journeys pin `en-US`, and English labels are longer than Japanese ones. A page that fits in Japanese can still overflow here: long button labels need wrapping (`whitespace-normal max-w-full`) or a stacked `join`.
- The instance runs from a copy of the checkout taken at `up`. After an app edit, copy the file into `$APP` (`vp dev` hot-reloads it) before re-sweeping, or the sweep measures the old code.
