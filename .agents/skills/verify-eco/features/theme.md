# Theme

The `Theme` menu switches between `Light` (`eco`), `Dark` (`eco-dark`) and `System`: in the header whenever its row fits it (`useHeaderExtras` in `src/ui/Header.tsx`), otherwise in the `Open menu` drawer. The choice persists in `localStorage['eco:theme']` (`src/lib/theme.ts`) and is applied before first paint by the head script in `void.config.ts`, which also migrates and removes the old `theme` key.

## Sub-features

- `theme-dark` sets `html[data-theme="eco-dark"]` when `Dark` is chosen, and it survives a reload.
- `theme-system` removes `data-theme` and `localStorage['eco:theme']` when `System` is chosen.
- `theme-drawer`: at 360 px the header has no `Theme` button; `Open menu` → the drawer's `Theme` section lists the same three buttons, and choosing one closes the drawer (`src/ui/AppMenu.tsx`).

## How to get to it (user POV)

- When the header row fits it (1536 px and 1280 px in English, signed out, both do; `header[data-extras]` is `full` or `shown`, never `hidden` or `unmeasured`): header button `Theme` (an icon with the accessible name `Theme`) → buttons `Light` / `Dark` / `System` (`aria-pressed` marks the active one) (`src/ui/Header.tsx`).
- When it does not fit (360 px always): `Open menu` → the same options in the drawer.

## Driving it with Playwright

Preconditions: `$V doctor` healthy.

- **Dark.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" theme`. At 1536×900 it clicks `Theme` → `Dark`. Result: `data-theme="eco-dark"`, still set after a reload (`dark.png`).
- **System.** `Theme` → `System`. Result: no `data-theme`; `result.json` shows `stored: null`.
- **Drawer.** At 360 px the journey finds no header `Theme`, opens `Open menu`, clicks `Dark`. Result: the drawer closes (`aria-expanded="false"` on `Open menu`), `data-theme="eco-dark"`, still set after a reload (`drawer-dark.png`).

## Gotchas

- The theme is browser-only (no server state), so the reload is the persistence proof.
- `System` follows `prefers-color-scheme`. Use `browser.newContext({ colorScheme: 'dark' })` to see it dark.
