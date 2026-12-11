# Sign in (password and passkey)

New accounts come only from the passkey sign-up on `/signup` (an email address, a name and a passkey, behind a Cloudflare Turnstile check) and sign back in with that passkey alone: they have no password and no recovery by email. The `/login` password form is for the seeded sample accounts. Better Auth's HTTP email sign-up is closed.

## Sub-features

- `signin-password` signs a seeded organizer in through the `/login` form; the session survives a reload and `/login` then redirects to `/`.
- `signin-passkey` signs up on `/signup` with a passkey, signs out from the `Account menu`, then signs in with `Sign in with a passkey` only.
- `passkey-server` rejects forged signatures, the wrong origin and replays (no browser).
- `signup-turnstile`: the account-creating step of the passkey sign-up (`afterVerification` in `auth.ts`) needs a Turnstile token in the header named by `TURNSTILE_TOKEN_HEADER` (`src/lib/turnstile.ts`); without one it answers 403 `TURNSTILE_REQUIRED`. Dev and a local `preview` use Cloudflare's always-pass test keys, which accept only `TURNSTILE_DUMMY_TOKEN`.
- `signup-email-closed`: `POST /api/auth/sign-up/email` answers 403 `EMAIL_SIGN_UP_DISABLED` (`auth.ts` `hooks.before`); the seed creates its users through the API directly.
- `signin-wallet-passkey` (not covered by a journey): the passkey named `xrpeco wallet` that `/wallet` makes belongs to no account, yet the OS offers it at sign-in too. Choosing it at `Sign in with a passkey` gets `PASSKEY_NOT_FOUND` from Better Auth, and `/login` shows `This passkey is not linked to an account. The passkey named “xrpeco wallet” only unlocks your wallet, and a passkey removed on the Account page no longer signs in. Choose the passkey with your name.` (`passkeyFailure` in `src/user/passkeyError.ts`, `src/user/PasskeyFailureAlert.tsx`). By hand: in a fresh context with one virtual authenticator, `Create wallet` on `/wallet` without signing up, then `/login` → `Sign in with a passkey`. The wallet's passkey is the only one on the authenticator, and the alert must appear.

## How to get to it (user POV)

- Header link `Sign in` → `/login` (heading `Sign in`) → button `Sign in with a passkey`. Below it, the divider `or sign in with a password (sample accounts only)` and the note `Accounts made on the sign-up page have no password. They sign in with a passkey above.` lead to the textboxes `Email`, `Password` and the button `Sign in`.
- `/login` → link `Create one with a passkey` → `/signup`, whose intro says an email address, a name and a passkey are needed and that the passkey is the only way to sign in → `Email` (note `One account per address. You sign in with the passkey, not with this address. We never send marketing email.`), `Name`, a `Passkey type` choice (two buttons: `This device’s biometrics (recommended)`, the default, or `Another device / security key`), button `Create account with a passkey`. The button stays disabled until the Turnstile widget has handed over its token. Above it, `Running the human check…` (`role=status`) shows while the check runs. If `challenges.cloudflare.com` cannot be reached, or does not answer within 20 s, an alert `The human check could not load…` with a `Try again` button replaces it, and while there is no token the button's `aria-describedby` points at that spot. When Cloudflare wants a click, the widget appears there too, `compact` when the form is narrower than 300 px (360 px screens).
- `Account menu` (header) → button `Sign out`.

## Driving it with Playwright

Preconditions: `$V doctor` healthy. Seed account `organizer@xrp.eco`, whose password is in `db/demo/data.ts`.

- **Password.** Run `bun …/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" signin-password`. It fills `Email` and `Password`, clicks `Sign in` (exact), and waits for `/`. Result: the `Account menu` button is present after a reload, `GET /api/auth/get-session` returns `organizer@xrp.eco`, and `GET /login` with the session returns 302.
- **Passkey.** Run `… signin-passkey`. It adds a CDP virtual authenticator (`hasPrf`, `ctap2`, `internal`) and signs up as `verify-<ms>@example.com`, then `Account menu` → `Sign out` (the `Sign in` link comes back), then `/login` → `Sign in with a passkey`. Result: `Account menu` is back and the session email equals the new account.
- **Server side.** Run `bun .agents/skills/verify-eco/scripts/passkey-ceremony.mjs "$BASE_URL"` (Node fails with `ERR_IMPORT_ATTRIBUTE_MISSING`). Result: every line `PASS`, exit 0, including `signup-without-turnstile-rejected` and `email-signup-disabled`.
- **DB check.** Run `$V sql "select u.email, count(p.id) passkeys from user u left join passkey p on p.userId = u.id group by u.email"`. Result: the new account has 1 passkey. Save the output as `db-passkeys.txt`.

## Gotchas

- After a passkey sign-up a device with no wallet lands on `/wallet?next=<next>` (and on `/verify-email?next=…` first when `EMAIL_FROM` is set; `afterSignUpPath`, `src/user/signUp.ts`), not on `/`. The journey's `Account menu` check still holds there.
- On `/signup` the submit button is `aria-disabled` (clicks dropped) until the Turnstile token arrives; it is truly `disabled` only for an invalid email or name. Server refusals: 403 `TURNSTILE_REQUIRED` (no token), 403 `TURNSTILE_FAILED` (bad token), 503 `TURNSTILE_UNAVAILABLE` (no secret, or the test pair on a public host).

- On `/login` the heading and the form button both read `Sign in`, and the button's name also prefix-matches `Sign in with a passkey`, so use the button role with `exact: true`. The header `Sign in` link is hidden on `/login`.
- `auth.ts` caches the session in a signed cookie for 5 minutes. Prove signed out by `Sign out` or a fresh context, not by deleting the `session` row.
- The virtual authenticator lives only as long as its CDP session. A new browser has no credential, so sign-up and sign-in must run in the same journey.
- Signing up with a seeded email fails before any prompt (`PASSKEY_EMAIL_TAKEN`). The journey uses a fresh address.
- The Turnstile widget loads from `challenges.cloudflare.com`, even with the test site key. Without network access to it `Create account with a passkey` never enables (after 20 s the page says `The human check could not load…`), and `signin-passkey`, `account` and `offline-forms` time out at sign-up.
- The submit label follows the `Passkey type` choice: with `Another device / security key` it reads `Create account with another device or security key`. The journey keeps the default.
- `GET /api/auth/passkey/generate-register-options` and `/api/auth/sign-in/email` use the `RATE_STRICT` bucket, 10 requests per 60 s per IP and path (`middleware/03.limits.ts`), then 429 `rate_limited` with `retry-after: 60`. One `passkey-ceremony.mjs` run makes 5 register-options calls, so running it twice within a minute, or with `signin-passkey`, `account` and `offline-forms`, can hit 429; wait 60 s.
