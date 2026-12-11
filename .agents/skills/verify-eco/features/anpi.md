# Safety report (anpi)

A person signs a safety status with their wallet passkey. The signed report becomes a QR code anyone can carry, and once online it lands in `/api/anpi` and on the public page `/anpi/<address>`.

## Sub-features

- `anpi-sign` signs a report: optional textbox `Evacuation shelter or area (optional)` and textbox `A short note` (stored together as `shelter / note`), then one of the buttons `Safe` / `Evacuated` / `Needs help`, which signs with the passkey (creating a wallet first if there is none) and posts at once; then the QR image `Signed safety report QR code`.
- `anpi-sync` sends the report to `POST /api/anpi` (outbox flush); `GET /api/anpi?address=` returns it.
- `anpi-public` lets `/anpi/<address>` show the latest status and note to anyone.
- `anpi-carry` reads another person's code (`Scan a QR code` / `Paste a code` → `Read`); an invalid code shows `This is not a valid signed report.`

## How to get to it (user POV)

- Nav `Safety` → `Safety check` → `/anpi`.
- `/anpi` → `Look someone up` → textbox `Wallet address` → `Look up`.

## Driving it with Playwright

Preconditions: `$V doctor` healthy; virtual authenticator (inside the journey).

- **Sign and sync.** Run `… journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" anpi`. It creates a wallet, types `verify <ms>`, and clicks `Evacuated`. Result: the QR image appears, and `GET /api/anpi?address=<r…>` returns 200 with `status: "EVACUATED"` and the note.
- **Public page.** Result: `/anpi/<r…>` shows the note.
- **DB check.** Run `$V sql "select address, status, note, at from anpi order by at desc limit 3"` and save it as `db-anpi.txt`.

## Gotchas

- A report dated up to 10 minutes ahead of the server clock is accepted; more than 10 minutes and up to 2 days ahead gets 425 `clock ahead` (the phone keeps it and retries); further ahead is 400 `invalid report` (`src/xrpl/anpi.ts` `CLOCK_SKEW_SECONDS`, `CLOCK_AHEAD_SECONDS`; `routes/api/anpi.ts`). The server keeps only reports at least as new as the stored one (same `at` replaces it); an older one gets 400 `older_than_stored`.
- `DELETE /api/anpi` takes a signed deletion: 403 `not yours`, 409 when a newer report exists, 400 for a bad deletion. A deleted report cannot be posted again (400 `deleted`). Not driven by the journey.
- Seeded anpi rows (90) belong to `resident-*` and named sample wallets, whose keys sit in `$APP/.void/seed-wallets.json`.
