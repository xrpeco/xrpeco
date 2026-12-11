import { expect, test } from 'vite-plus/test';
import { depositDisabled, showsRlusdBlocker } from '../sonaeFund.ts';

const idle = {
  drops: 1_000_000n as bigint | null,
  factsLoading: false,
  micro: null as bigint | null,
  pending: false,
  rlusd: false,
  rlusdBlocked: null,
};

test('XRP deposit needs a positive amount and no pending task', () => {
  expect(depositDisabled({ ...idle, drops: null })).toBe(true);
  expect(depositDisabled({ ...idle, pending: true })).toBe(true);
  expect(depositDisabled(idle)).toBe(false);
});

test('RLUSD deposit waits for the ledger read and any blocker', () => {
  const rlusd = { ...idle, drops: null, rlusd: true, micro: 5n };

  expect(depositDisabled({ ...rlusd, micro: 0n })).toBe(true);
  expect(depositDisabled({ ...rlusd, factsLoading: true })).toBe(true);
  expect(depositDisabled({ ...rlusd, rlusdBlocked: 'box-line' })).toBe(true);
  expect(depositDisabled(rlusd)).toBe(false);
});

test('the RLUSD blocker shows for RLUSD always, and for the issuer reasons on XRP', () => {
  const donor = 'rDonor';
  const issuer = 'rIssuer';

  expect(showsRlusdBlocker({ donor, issuer, rlusd: false, rlusdBlocked: 'box-line' })).toBe(false);
  expect(showsRlusdBlocker({ donor, issuer, rlusd: false, rlusdBlocked: 'locking-off' })).toBe(
    true,
  );
  expect(showsRlusdBlocker({ donor: null, issuer, rlusd: true, rlusdBlocked: 'box-line' })).toBe(
    false,
  );
  expect(showsRlusdBlocker({ donor, issuer, rlusd: true, rlusdBlocked: 'box-line' })).toBe(true);
});
