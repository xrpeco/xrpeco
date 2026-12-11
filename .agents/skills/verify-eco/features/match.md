# Matching gifts

On a relief box (`/c/<id>`) the card `Matching gifts` says whether a sponsor has locked a match, and a signed-in wallet sees the sponsor form.

## Sub-features

- `match-status` is `GET /api/match?campaign=<id>[&gifts=<hash,…>]`: `configured` is true only when `MATCH_SECRET` is set and at least 32 characters (`MIN_SECRET_LENGTH`, `routes/api/match.ts`; the instance gets a throwaway one), with `taken` (escrows another donor claimed in the last 10 minutes, `CLAIM_STALE_MS`), `used` (`{escrow, gift}` rows for those of the visitor's gift hashes a release already used) and `slots` (filled only with `count=1..8&sponsor=<address>`). It has no `released` field. A plain status call for an unknown box is 200 with `slots: []`; only with `count`, `sponsor` and a configured secret is an unknown box 404 `unknown_campaign`, a box with Deposit Authorization 409 `deposit_auth`, and a failed ledger read of the box 503 `unavailable` (its sponsors' releases would be refused by the ledger; the plain status call stays 200), and no `campaign` is a 4xx.
- `match-card` shows `No sponsor has locked a match for this box yet.` and `Released so far: 0` while no escrow exists (`Released so far: at least <n>` when the box's history is longer than one read). `Released so far` counts the box's validated match EscrowFinishes in its own `account_tx` (`countMatchReleases`, `src/match/match.ts`); with open units it reads `A sponsor has locked <x> XRP in <n> escrows that only this box can receive.`
- `match-sponsor` (wallet, not the box's own) offers `Amount per unit` (prefilled `10`), `Number of units` (prefilled `8`, at most 40), `Days until unreleased units return` (prefilled `30`, only for a box without a deadline), the note `One passkey confirmation for every 8 units.`, and `Lock matching units`, disabled while the amount does not parse as XRP or a lock is in progress. On a Deposit Authorization box the lock is refused with `This box accepts payments only from accounts it authorized, … Nothing was locked.`
- `match-release`: once the visitor's own gifts made after the unit was locked add up to at least one unit (one gift, or up to 12 smaller ones), the card offers `Release the match for my gift of <n> XRP`, confirmed with the passkey; until then it says `Give at least one unit to this box, then release the sponsor's match here.` Gifts from the box or its organizer never count, and units within 2 minutes of their CancelAfter are not offered (`src/campaign/ui/MatchPanel.tsx`, `src/match/match.ts`). Not driven by the `match` journey.

## How to get to it (user POV)

- Home → a relief box → the `Matching gifts` card below the donate form (open, not-yet-ended relief boxes only; `src/campaign/ui/CampaignOverviewCards.tsx`).

## Driving it with Playwright

Preconditions: `$V doctor` healthy; a fresh context with the virtual authenticator (the journey creates the wallet).

- **Run.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" match`. Result: `/api/match?campaign=amakusa-meals` is 200 with `configured: true` and no `released` field, the card and the form show, and the button follows the amount (`sponsor-form.png`).
- **Lock / release (manual, real testnet).** Needs a funded wallet and a sponsor session; not in `journeys.mjs`.

## Gotchas

- Without `MATCH_SECRET` (or with one shorter than the minimum) `configured` is false and the card disappears, unless the box still has open matching escrows (`src/campaign/ui/MatchPanel.tsx` hides it only when both hold): the journey FAILs, it does not skip.
- Once the box is closed or past its deadline, the card is gone whatever `MATCH_SECRET` is.
- RLUSD gifts never release a unit; the donate form says so (see [rlusd.md](./rlusd.md)).
