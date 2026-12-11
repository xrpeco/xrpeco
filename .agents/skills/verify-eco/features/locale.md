# Language

The UI is English in the source and translated to Japanese, Simplified Chinese, Korean and Vietnamese (`src/lib/AvailableLanguages.tsx`). The server always renders Japanese (`<html lang="ja">`). After hydration a saved choice (`localStorage['fbtee:locale']`) wins; without one, the first browser language with a matching language subtag is used, otherwise Japanese stays.

## Sub-features

- `locale-default`: the server HTML is Japanese; `ja-JP` and `fr-FR` browsers get Japanese, `en-US` gets English, `zh-TW` gets Simplified Chinese.
- `locale-switch`: the combobox `Change language` saves the choice, and it survives a reload.

## How to get to it (user POV)

- Header combobox `Change language` whenever the header row fits it (`useHeaderExtras` in `src/ui/Header.tsx`; at 360 px it never does), otherwise inside `Open menu` under `Language` (`src/ui/AppMenu.tsx`).

## Driving it with Playwright

Preconditions: `$V doctor` healthy; contexts without the en-US pin (`pin: false` in `journeys.mjs`).

- **Default.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" locale`. It fetches `/` (server HTML has `lang="ja"` and the Japanese headline `災害支援も寄付も`), then opens `/` at 1536×900 in `ja-JP`, `en-US`, `fr-FR` and `zh-TW` contexts and checks the switcher's value in each (the header copy, or the closed drawer's when that language's labels do not fit).
- **Switch (drawer).** At 360×740 (too narrow for the header switcher) it opens `Open menu`, selects `ko-KR` in the drawer's switcher and reloads. Result: `localStorage['fbtee:locale'] === 'ko-KR'`. The journey asserts only the stored value; check the Korean text in `ko-KR-after-reload.png`.

## Gotchas

- The browser language only applies without a saved choice (`src/lib/LocaleContext.tsx`), so a visitor who picked Japanese keeps it.
- Every other journey pins `en-US` first through the saved choice, so accessible names stay English on any machine.
- Prefecture names, campaign data and seed text stay Japanese in every locale (they are data, not UI strings).
