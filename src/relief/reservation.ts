import { and, db, eq } from 'void/db';
import { reliefReservation } from '../../db/schema.ts';
import { claimReservation } from '../lib/reservation.ts';

/** A reservation that is not a resident: whoever holds it is counting and filling the places for proxies (MAX_PROXIES). */
export const PROXY_SLOT = 'proxy-slot';

/** Held while expired escrows are being returned (`cancelExpiredGrants`), so two presses or a press and the cron send once. */
export const CANCEL_SLOT = 'cancel-slot';

/** Held while donor escrows are locked: each donor key signs one request at a time, and its budget is read once per request. */
export const ESCROW_SLOT = 'escrow-slot';

/** Held while the damage oracle runs (src/relief/oracleRun.ts), so two cron runs never ask the model twice. */
export const ORACLE_SLOT = 'oracle-slot';

/**
 * Holds `key` (a resident's govIdHash or a named slot) and returns its release; null while another request holds it
 * and has not expired. A reservation outlives escrow creation for the 2-minute window the ledger may take to show it,
 * and is dropped at once when nothing was locked. The release drops only this hold: a request that ran past the
 * window must not drop the row of the request that took the key after it.
 */
export const reserveResident = async (key: string): Promise<(() => Promise<void>) | null> => {
  let heldSince = new Date();
  const held = await claimReservation({
    key,
    keyColumn: reliefReservation.key,
    table: reliefReservation,
    timestampColumn: reliefReservation.createdAt,
    values: (createdAt) => {
      heldSince = createdAt;

      return { createdAt, key };
    },
  });

  return held
    ? async () => {
        await db
          .delete(reliefReservation)
          .where(and(eq(reliefReservation.key, key), eq(reliefReservation.createdAt, heldSince)));
      }
    : null;
};
