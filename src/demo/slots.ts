// Reservation keys (src/relief/reservation.ts reserveResident) that the staff demo actions hold, so two runs never
// send the same payments twice.

/** Held while the households' RLUSD is being sent back to the donors (`refillDemo`), so two refills never plan the same payments. */
export const REFILL_SLOT = 'refill-slot';

/** Held by `fundProdSeedLedger`, so two runs never send the same gifts. */
export const PROD_SEED_SLOT = 'prod-seed-slot';

/** Held while the server-held accounts are being opened from the faucet (`openDemoAccounts`), so two runs never fund one twice. */
export const ACCOUNTS_SLOT = 'accounts-slot';
