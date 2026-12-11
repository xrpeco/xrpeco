import { and, db, isNull, lt } from 'void/db';
import {
  faucetGrant,
  reliefCosign,
  reliefReservation,
  session,
  verification,
} from '../../db/schema.ts';

/**
 * Better Auth deletes a verification row only when it reads it again, so a passkey ceremony that is started and
 * abandoned (an anonymous GET of generate-authenticate-options) would leave its challenge in D1 for good.
 */
export const purgeExpiredVerifications = async (now = new Date()) => {
  await db.delete(verification).where(lt(verification.expiresAt, now));
};

/**
 * Signed-in sessions hold the IP address and user agent the browser sent, so an expired one is deleted rather than
 * left forever (Better Auth only replaces the row when that user signs in again).
 */
export const purgeExpiredSessions = async (now = new Date()) => {
  await db.delete(session).where(lt(session.expiresAt, now));
};

/** A co-sign request nobody completed expires (src/relief/cosign.ts); its transaction can no longer be sent. */
export const purgeExpiredCosigns = async (now = new Date()) => {
  await db
    .delete(reliefCosign)
    .where(and(lt(reliefCosign.expiresAt, now), isNull(reliefCosign.submittedHash)));
};

// A relief lock is held for minutes (src/relief/reservation.ts); a day-old row is left over from a crashed run.
const RESERVATION_TTL_MS = 24 * 60 * 60 * 1000;

/** Locks whose holder never released them (a crashed request) would otherwise block that key forever. */
export const purgeStaleReservations = async (now = new Date()) => {
  await db
    .delete(reliefReservation)
    .where(lt(reliefReservation.createdAt, new Date(now.getTime() - RESERVATION_TTL_MS)));
};

/**
 * The keyed IP hash only counts today's drips per network (routes/api/faucet.ts), so it is dropped once the UTC day it
 * was granted in is over; the row stays, since it is what keeps an address to one drip ever.
 */
export const forgetFaucetClients = async (now = new Date()) => {
  await db
    .update(faucetGrant)
    .set({ client: null })
    .where(lt(faucetGrant.grantedAt, new Date(new Date(now).setUTCHours(0, 0, 0, 0))));
};

/** The daily sweep (crons/periodic.ts, 02:00 UTC): expired rows that no request will ever read again. */
export const purgeExpiredRows = async (now = new Date()) => {
  await Promise.all([
    purgeExpiredVerifications(now),
    purgeExpiredSessions(now),
    purgeExpiredCosigns(now),
    purgeStaleReservations(now),
    forgetFaucetClients(now),
  ]);
};
