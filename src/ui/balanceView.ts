import type { AccountState } from '../xrpl/account.ts';
import type { LedgerRead } from '../xrpl/useLedger.ts';

// A read that is still loading or failed says nothing about activation, so the faucet waits for it.
export const faucetActivation = (
  account: LedgerRead<AccountState>,
): 'loading' | 'error' | 'unactivated' | 'activated' => {
  if (account.status === 'loading') {
    return 'loading';
  }
  if (account.status === 'error') {
    return 'error';
  }
  return account.data.status === 'missing' ? 'unactivated' : 'activated';
};
