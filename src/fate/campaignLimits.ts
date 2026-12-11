// Kept apart from `server.ts` so the forms can enforce the limits without pulling the server into the browser bundle.
/** Payouts one spending report may cite. */
export const UPDATE_TX_MAX = 10;

/** The largest campaign goal, 1,000,000,000 XRP in drops. */
export const GOAL_MAX_DROPS = 1_000_000_000_000_000;
