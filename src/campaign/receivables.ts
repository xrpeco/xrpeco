import type { Credential } from '../xrpl/credential.ts';
import { canCancelEscrow, type Escrow } from '../xrpl/escrow.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';
import { type BonusCheck, isCheckExpired } from './bonus.ts';

/** Everything on the ledger that is waiting on one person to take it. Each list is acted on with their own passkey. */
export type Receivables = {
  /** Checks to cash (bonuses not yet expired). */
  cash: Array<BonusCheck>;
  /** Credentials issued to them that they have not accepted. */
  accept: Array<Credential>;
  /** Their own uncashed bonus checks past their expiry: cancelling returns the reserve each holds. */
  cancelChecks: Array<BonusCheck>;
  /** Their own escrows past CancelAfter: cancelling returns the money (a pledge, or a sponsor's unmatched slot). */
  cancelEscrows: Array<Escrow>;
};

/**
 * Sorts what a wallet has read into what it can act on now. Matching gifts release to the box, so a donor has nothing
 * to take there; a sponsor's slots that were never matched come back through `cancelEscrows` once they expire.
 */
export const receivables = ({
  address,
  checks,
  credentials,
  escrows,
  nowUnix,
  sponsored,
}: {
  address: string;
  /** Checks addressed to the wallet. */
  checks: ReadonlyArray<BonusCheck>;
  credentials: ReadonlyArray<Credential>;
  /** Escrows the wallet owns. */
  escrows: ReadonlyArray<Escrow>;
  nowUnix: number;
  /** Checks the wallet sent. */
  sponsored: ReadonlyArray<BonusCheck>;
}): Receivables => ({
  accept: credentials.filter((credential) => !credential.accepted && !credential.expired),
  cancelChecks: sponsored.filter(
    (check) => check.sponsor === address && isCheckExpired(check, nowUnix),
  ),
  cancelEscrows: escrows.filter(
    (escrow) =>
      escrow.Account === address &&
      escrow.CancelAfter !== undefined &&
      canCancelEscrow(escrow.CancelAfter + RIPPLE_EPOCH, nowUnix),
  ),
  cash: checks.filter((check) => !isCheckExpired(check, nowUnix)),
});

export const hasReceivables = ({ accept, cancelChecks, cancelEscrows, cash }: Receivables) =>
  accept.length + cancelChecks.length + cancelEscrows.length + cash.length > 0;
