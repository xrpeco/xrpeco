# Monthly give reminder

On `/give`, a donor with a wallet sees the reminder under the basket (enabled once boxes are checked) and can ask for a monthly Web Push that opens the basket with those boxes and amount. The reminder only opens the basket; the donor signs every gift.

## Sub-features

- `reminder-controls` shows `Monthly give reminder`, the select `Day of the month`, and `Remind me monthly with these boxes`.
- `reminder-hidden` renders nothing when `VAPID_PUBLIC_KEY` is unset.
- `reminder-set` (manual): once subscribed, the card says which day a notification arrives, whether `Emergency alerts are on for this device too.` or `Emergency alerts are off; only this reminder arrives.`, and offers `Stop the reminder`.

## How to get to it (user POV)

- `/give` → check at least one box (needs a wallet) → the reminder under the `Give … XRP` button.

## Driving it with Playwright

Preconditions: the instance sets a throwaway `VAPID_PUBLIC_KEY` (`verify-eco.sh up`); the virtual authenticator creates the wallet.

- **Run.** `bun .agents/skills/verify-eco/scripts/journeys.mjs "$BASE_URL" "$EVIDENCE_DIR" reminder`. Result: the heading, the select (set to 15) and the button show after one box is checked (`reminder.png`).
- **Subscribe (manual).** Subscribing needs a real push service and permission; not in `journeys.mjs`.

## Gotchas

- A device that only turned on the reminder stores `push_subscription.alerts = false` and gets no emergency alerts (`src/news/push.ts`). `Stop the reminder` unsubscribes such a device entirely; with alerts on it only clears the reminder.

- Delivery: `crons/periodic.ts` runs `crons/_reminder.ts` daily at 00:00 UTC (09:00 JST) for subscriptions whose `remind_day` is the JST date; the push 「毎月の備え募金の日です」 opens `/give?to=<ids>&amount=<xrp>` (`src/news/reminder.ts`).
- With no key the whole block is absent: the journey FAILs rather than skipping.
- The button stays disabled until the browser can push (`usePush` ready: a service worker exists, which only production builds register, so on the `up` dev instance it is always disabled; subscribing by hand needs `verify-eco.sh preview`) and a box is checked. The journey types no amount, so the button is disabled in `reminder.png` as expected. It is also disabled, with no message, for more than 5 boxes (`REMIND_BOXES_MAX`), when the chosen boxes do not all share one amount (`sharedAmount` in `src/give/basket.ts` gives `''`), or when the amount does not parse (`src/give/ui/MonthlyReminder.tsx`).
