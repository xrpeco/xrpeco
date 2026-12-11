import type { EscrowBlocker } from '../xrpl/rlusd.ts';

// The deposit button stays off until the amount is usable and, for RLUSD, the ledger has been read and shows no blocker.
export const depositDisabled = ({
  drops,
  factsLoading,
  micro,
  pending,
  rlusd,
  rlusdBlocked,
}: {
  drops: bigint | null;
  factsLoading: boolean;
  micro: bigint | null;
  pending: boolean;
  rlusd: boolean;
  rlusdBlocked: EscrowBlocker | null;
}) => pending || (rlusd ? !micro || micro <= 0n || rlusdBlocked !== null || factsLoading : !drops);

// The donor is told why RLUSD is off. A trust-line or balance problem only shows once RLUSD is picked, since XRP still works then.
export const showsRlusdBlocker = ({
  donor,
  issuer,
  rlusd,
  rlusdBlocked,
}: {
  donor: string | null;
  issuer: string | null;
  rlusd: boolean;
  rlusdBlocked: EscrowBlocker | null;
}) =>
  donor !== null &&
  issuer !== null &&
  rlusdBlocked !== null &&
  (rlusd || rlusdBlocked === 'locking-off' || rlusdBlocked === 'no-issuer');
