# Code quality checks

> English translation of [pattern.md](../pattern.md). The Japanese file is the source; where they differ, it wins.

This page says which tool runs which check, and why rules were added or removed. The rules and their values live in `vite.config.ts`, which is the source of truth. This page does not copy them.

## Checks

| Check      | What it covers                                                                                                                                 |
| ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `vp check` | Formatting (Oxfmt), lint (Oxlint), and type checking in one run. `vp check --fix` fixes what it can. Always run it before handing off a change |
| `vp test`  | Vitest                                                                                                                                         |

Lint uses type information (`typeAware`), and it also runs type checking (`typeCheck`). A type error stops the check the same way a lint error does.

## Lint

The base is `@nkzw/oxlint-config`. It enables the Oxlint plugins `typescript`, `import`, `jsx-a11y`, `oxc`, `promise`, `react`, `unicorn`, and `vitest`. It also loads these JS plugins:

- `@nkzw/eslint-plugin`: bans `instanceof`, requires dependency arrays on `useEffect`, and so on.
- 12 `quality/*` rules: they ban chaining array `.filter()` into `.map()`, asserting a type after widening it, functions that return `unknown`, `Reflect.get`, and so on.
- `eslint-plugin-no-only-tests`: stops tests that still use `.only`.

### Rules we added

| Rule                         | Reason                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `oxc/no-accumulating-spread` | Spreading inside a loop to rebuild an array or object takes time that grows with the square of the number of items |
| `no-restricted-imports`      | Keeps imports of demo-only code (`demo/`) inside the allowlisted seam ([demo/README.md](demo/README.md))           |

Each type assertion (`as`) needs a `// SAFETY:` comment just above it that gives the reason (example: `src/ui/Senbazuru.tsx`). Lint does not check this, so a reader has to catch a missing comment. `void/db`, `void/env`, and `void/auth` have no way to be swapped out, so tests replace them, and the XRPL send and receive paths, with `vi.mock`.

### Rules we changed

| Rule                             | Setting                        | Reason                                                                                                                                                                                 |
| -------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `import/no-namespace`            | Allowed for `valibot` only     | valibot is meant to be used as `import * as v`. Importing its names directly makes `string`, `object`, and `parse` shadow local names                                                  |
| `unicorn/prefer-dom-node-append` | Off                            | The auto-fix rewrites `const el = parent.appendChild(child)` as `parent.append(child)`, so the return value becomes `undefined`. This caused map popups to throw an error on every tap |
| `no-console`                     | Off for `db/demo/seed.ts` only | For the seed script's output                                                                                                                                                           |

## Formatting

Oxfmt (`fmt` in Vite+) does the formatting. It uses single quotes, and it sorts imports, the scripts in `package.json`, and Tailwind classes (based on `src/App.css`). Details such as indentation are set in the config files.

## Excluded from lint and formatting

| Target                                                                                                            | Reason                                                                                                                                                                                             |
| ----------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Build output and generated files (`dist`, `.cloudflare`, `.fate`, `.void`, `.void-wrangler.jsonc`)                | People do not write these                                                                                                                                                                          |
| Lock files (`void.lock.json`, `bun.lock`) and Drizzle meta (`db/migrations/meta/**`). Only formatting is excluded | People do not write these. Lint only reads JS and TS to begin with, so lock files are not listed as lint exclusions (`vite.config.ts` holds the full list, including `vite.config.ts.timestamp-*`) |
| Slidev slides (`slides/*.md`). Only formatting is excluded                                                        | Formatting puts a blank line after the `---` of each slide's frontmatter, which turns that frontmatter into a slide                                                                                |
| Agent config (`.agents/`, `.claude/`, `.codex/`, `.cursor/`, and so on)                                           | These are not app code. The check scripts in `.agents/skills/verify-eco/` are also here, so lint does not run on them                                                                              |

## On-screen text (fbtee)

On-screen text is written in English and translated with fbtee. The default display language is Japanese, and both the server HTML and the first client render are in Japanese (`src/lib/LocaleContext.tsx`). The other languages (English, Simplified Chinese, Korean, and Vietnamese) load only when someone selects them.

- Wrap on-screen text in `<fbt desc="note for translators">Text</fbt>`. For string attributes such as `placeholder` and `aria-label`, use `fbs('Text', 'note for translators')` from `fbtee`. In `desc`, say which screen and which part it belongs to (example: `Campaign: thousand cranes caption`).
- After you add or change text, run `vp run fbtee:prepare`, which gathers the strings (`fbtee:collect`) and updates the 4 files in `translations/` (Japanese, Chinese, Korean, and Vietnamese).
- Translate the entries marked `"status": "new"`, and remove `status` once translated. Run `vp run fbtee:translate` (or `vp run fbtee:all`).
- Commit `translations/`. The runtime files in `src/translations/` are generated and are not managed by git.
- To add a language, add it to `src/lib/AvailableLanguages.tsx`, to the `fbtee:prepare` script, to the hard-coded `--locales` list in `.github/workflows/ci.yml`, to `LANGUAGES` in `src/agent/context.ts`, and to `MAIL` / `MAIL_LOCALES` in `src/user/emailVerification.ts`. If nothing is saved, the first browser language that matches is used. If none match, the page stays in Japanese. This way, a person who cannot read Japanese during a disaster does not have to look for how to switch.
