import type { RpcClient } from 'xrp-dev/client';
import { readAccount, readObjects, spendable } from '../xrpl/account.ts';
import { readRlusdLine, rlusdIssuer } from '../xrpl/rlusd.ts';

type CloseRefusal = 'escrows' | 'rlusd' | 'xrp';

/** Sent to the browser as the error message of `campaign.close`. */
export const CLOSE_REFUSAL_CODES = {
  escrows: 'BOX_HAS_ESCROWS',
  rlusd: 'BOX_HOLDS_RLUSD',
  xrp: 'BOX_HOLDS_XRP',
} as const satisfies Record<CloseRefusal, string>;

// The base and owner reserves never leave an account that exists, so "empty" means nothing above the reserve. A few
// drops left over from fees do not count: sending them would cost more than they are worth.
const DUST_DROPS = 1000n;

/**
 * Why the box account cannot be closed yet, read from the validated ledger; null when it can. An escrow either way
 * (a pledge or match the box still waits for, or one it made) is a promise still running, so it blocks too.
 */
export const closeRefusal = async (
  client: RpcClient,
  account: string,
  network: string,
): Promise<CloseRefusal | null> => {
  const issuer = rlusdIssuer(network);

  const [state, escrows, line] = await Promise.all([
    readAccount(client, account),
    readObjects(client, account, 'escrow'),
    issuer ? readRlusdLine(client, account, issuer) : null,
  ]);

  if (escrows.length > 0) {
    return 'escrows';
  }

  if (spendable(state) >= DUST_DROPS) {
    return 'xrp';
  }

  return line && line.balance > 0n ? 'rlusd' : null;
};
