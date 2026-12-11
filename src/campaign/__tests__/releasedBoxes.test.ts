import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { entropyToSeed } from 'xrp-dev/wallet';
import { fakeCaches, fakeLedger, testWallet } from '../../test/fakes.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { releasedBoxAccounts } from '../releasedBoxes.ts';

const BOX = testWallet(70).address;
const ledger = vi.hoisted(() => ({ down: false, reads: 0 }));

vi.mock('void/env', () => ({
  env: {
    XRPL_NETWORK: 'xrpl:testnet',
    XRPL_VERIFIER_SEED: entropyToSeed(new Uint8Array(16).fill(3), 'ed25519'),
  },
}));

vi.mock('../../xrpl/serverClient.ts', () => ({
  historyClient: () =>
    fakeLedger({
      account_objects: ({ account }) => {
        ledger.reads += 1;

        if (ledger.down) {
          throw new Error('noNetwork');
        }

        return {
          account_objects: [
            { CredentialType: CREDENTIALS.KAIHO, Flags: 0, Issuer: account, Subject: BOX },
          ],
        };
      },
    }).client,
}));

const pending: Array<Promise<unknown>> = [];
const later = (task: Promise<unknown>) => {
  pending.push(task);
};

beforeEach(() => {
  pending.length = 0;
  vi.stubGlobal('caches', fakeCaches().caches);
  ledger.down = false;
  ledger.reads = 0;
});

test('the released boxes are read from the ledger once and shared by the requests that follow', async () => {
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);
  expect(ledger.reads).toBe(1);
});

test('an unreadable ledger is logged, null and not cached, so the next request tries again', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);

  ledger.down = true;
  expect(await releasedBoxAccounts('https://eco.test', later)).toBeNull();
  expect(logged).toHaveBeenCalledWith('released boxes: ledger unread', expect.any(Error));

  ledger.down = false;
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);
  expect(ledger.reads).toBe(2);
});

test('after a minute the stale list answers at once and the ledger is read again behind it', async () => {
  vi.useFakeTimers({ now: 0 });
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);

  vi.setSystemTime(61_000);
  ledger.down = true;
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);
  await Promise.all(pending);
  expect(logged).toHaveBeenCalledWith('released boxes: ledger unread', expect.any(Error));
  expect(ledger.reads).toBe(2);
  ledger.down = false;
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);
  await Promise.all(pending);
  expect(ledger.reads).toBe(3);
  vi.useRealTimers();
});

test('stale hits while a refresh is still reading start no second ledger read', async () => {
  vi.useFakeTimers({ now: 0 });
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);

  vi.setSystemTime(61_000);
  const stale = await Promise.all([
    releasedBoxAccounts('https://eco.test', later),
    releasedBoxAccounts('https://eco.test', later),
    releasedBoxAccounts('https://eco.test', later),
  ]);

  expect(stale).toEqual([[BOX], [BOX], [BOX]]);
  expect(pending).toHaveLength(1);
  await Promise.all(pending);
  expect(ledger.reads).toBe(2);

  // Once that refresh settled, a later stale hit may read again.
  vi.setSystemTime(200_000);
  expect(await releasedBoxAccounts('https://eco.test', later)).toEqual([BOX]);
  await Promise.all(pending);
  expect(ledger.reads).toBe(3);
  vi.useRealTimers();
});
