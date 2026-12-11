// Pages that read only the device and the ledger. `src/sw.ts` saves them at install and serves the saved copy
// offline; `OfflineLink` (`src/ui/nav.tsx`) loads pages as full documents when offline so the worker can answer.
export const OFFLINE_PATHS = [
  '/pay',
  '/receive',
  '/anpi',
  '/proxy',
  '/wallet',
  '/map',
  '/board',
  '/contacts',
  '/disaster',
  '/news',
] as const;

/**
 * The installed app opens here. `src/sw.ts` saves it at install and keeps it with the tool pages (no 24-hour
 * expiry), so disaster mode's home still opens offline days after the last visit. Not in `OFFLINE_PATHS`: those are
 * the tool pages the readiness checklist counts and the precache plan walks.
 */
export const OFFLINE_HOME = '/';

/** The cache `src/sw.ts` keeps them in, keyed by pathname. */
export const OFFLINE_CACHE = 'tools';

/** Where `src/sw.ts` saves them while a new version waits to take over; they go live on its activation. */
export const STAGED_OFFLINE_CACHE = `${OFFLINE_CACHE}-next`;

/**
 * Code, styles and fonts that are not precached, cached by `src/sw.ts` on first use. Named `assets` from when images
 * shared it; `warmCodeCache` (src/ui/UpdatePrompt.tsx) adds what the first visit loaded before the worker took over.
 */
export const CODE_CACHE = 'assets';
