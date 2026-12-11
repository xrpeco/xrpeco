import { expect, test } from 'vite-plus/test';
import { faucetActivation } from '../balanceView.ts';

test('faucet waits while the ledger read is loading or failed', () => {
  expect(faucetActivation({ status: 'loading' })).toBe('loading');
  expect(faucetActivation({ error: 'boom', status: 'error' })).toBe('error');
});

test('faucet offers activation only for an account the ledger does not have', () => {
  expect(faucetActivation({ data: { status: 'missing' }, status: 'ready' })).toBe('unactivated');
  expect(
    faucetActivation({
      data: {
        balance: 5_000_000n,
        lastTx: null,
        ledgerIndex: 1,
        ownerCount: 0,
        reserves: { base: 1_000_000n, increment: 200_000n },
        status: 'active',
      },
      status: 'ready',
    }),
  ).toBe('activated');
});
