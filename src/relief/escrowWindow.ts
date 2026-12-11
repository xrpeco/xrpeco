import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';

type EscrowWindow =
  | { kind: 'active'; remainingPercent: number }
  | { kind: 'expired' }
  // The ledger gave no creation time, so no honest ratio exists.
  | { kind: 'unknown' };

/**
 * Where an open escrow stands between the ledger close time of its EscrowCreate and its CancelAfter. The app stamps
 * CancelAfter a few seconds before the ledger closes the create, so the window is that much shorter than the term.
 */
export const escrowWindow = (
  grant: { cancelAfterUnix: number; createdAtUnix: number },
  nowUnix: number,
): EscrowWindow => {
  if (nowUnix >= grant.cancelAfterUnix) {
    return { kind: 'expired' };
  }

  const term = grant.cancelAfterUnix - grant.createdAtUnix;

  // A transaction without a date reads as the Ripple epoch itself.
  if (grant.createdAtUnix <= RIPPLE_EPOCH || term <= 0) {
    return { kind: 'unknown' };
  }

  const remaining = (grant.cancelAfterUnix - nowUnix) / term;

  return { kind: 'active', remainingPercent: Math.ceil(Math.min(1, remaining) * 100) };
};
