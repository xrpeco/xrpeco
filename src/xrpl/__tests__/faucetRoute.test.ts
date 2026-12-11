import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { encodeSeed } from 'xrp-dev/address';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import { faucetGrant } from '../../../db/schema.ts';
import { POST } from '../../../routes/api/faucet.ts';
import { errorOf, fakeLedger, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { clientKey, DAILY_DRIPS, type Grant, IP_DRIPS, resolveIpDrips } from '../faucet.ts';
const CHALLENGE_SECRET = 'faucet-test-secret';

const { envBox, grantTestXrp, readAccountGate } = vi.hoisted(() => ({
  envBox: { seed: '' },
  grantTestXrp: vi.fn<(_client: RpcClient, _options: unknown) => Promise<Grant>>(),
  readAccountGate: { current: null as Promise<void> | null, waiting: 0 },
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: {
    ECO_CHALLENGE_SECRET: 'faucet-test-secret',
    get XRPL_FAUCET_SEED() {
      return envBox.seed;
    },
    XRPL_NETWORK: 'xrpl:testnet',
  },
}));

envBox.seed = encodeSeed(new Uint8Array(16).fill(99), 'ed25519');

const ledger = fakeLedger({
  account_info: () => {
    throw new ClientError({ message: 'actNotFound', reason: 'rippled_error' });
  },
});

const gatedClient: RpcClient = {
  ...ledger.client,
  request: async (method, params) => {
    if (method === 'account_info') {
      readAccountGate.waiting += 1;

      if (readAccountGate.current) {
        await readAccountGate.current;
      }
    }

    return ledger.client.request(method, params);
  },
};

vi.mock('../serverClient.ts', () => ({ serverClient: () => gatedClient }));

vi.mock('../faucet.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../faucet.ts')>()),
  grantTestXrp,
}));

// SAFETY: the request is handled by the route alone; Void's context adds members it never touches here.
const app = new Hono()
  .onError((_error, c) => c.json({ error: 'internal' }, 500))
  .post('/api/faucet', partialFake<typeof POST, Handler>(POST));

const drip = (address: string, ip = '203.0.113.10') =>
  app.request('/api/faucet', {
    body: JSON.stringify({ address }),
    headers: { 'cf-connecting-ip': ip, 'content-type': 'application/json' },
    method: 'POST',
  });

beforeEach(() => {
  clearTables('faucet_grant');
  readAccountGate.current = null;
  readAccountGate.waiting = 0;
  grantTestXrp.mockReset();
  grantTestXrp.mockResolvedValue({ hash: 'A'.repeat(64), status: 'sent' });
});

test('concurrent requests for the same address reserve once and answer 409 already_granted on the second', async () => {
  const gate = Promise.withResolvers<void>();
  readAccountGate.current = gate.promise;

  const address = testWallet(1).address;
  const first = drip(address);
  const second = drip(address);

  await vi.waitFor(() => expect(readAccountGate.waiting).toBe(2), { interval: 1 });
  gate.resolve();

  const [a, b] = await Promise.all([first, second]);
  const responses = [a, b].toSorted((x, y) => x.status - y.status);

  expect(responses.map((res) => res.status)).toEqual([200, 409]);
  expect(await errorOf(responses[1]!)).toBe('already_granted');
  expect(grantTestXrp).toHaveBeenCalledOnce();

  const rows = await db.select().from(faucetGrant);
  expect(rows).toMatchObject([{ address, hash: 'A'.repeat(64) }]);
});

test('IP cap returns 429 ip_cap both on concurrent reservation SQL race and subsequent requests', async () => {
  const ip = '203.0.113.42';
  const key = clientKey(CHALLENGE_SECRET, ip)!;
  const now = new Date();

  await db.insert(faucetGrant).values(
    Array.from({ length: IP_DRIPS - 1 }, (_, index) => ({
      address: testWallet(index + 10).address,
      client: key,
      grantedAt: now,
      hash: `${'B'.repeat(62)}${String(index).padStart(2, '0')}`,
    })),
  );

  // Two different unfunded addresses race for the final IP slot: both pass the pre-check (19 < 20)
  // and hit the atomic INSERT ... WHERE count < IP_DRIPS reservation SQL.
  const gate = Promise.withResolvers<void>();
  readAccountGate.current = gate.promise;

  const first = drip(testWallet(50).address, ip);
  const second = drip(testWallet(51).address, ip);

  await vi.waitFor(() => expect(readAccountGate.waiting).toBe(2), { interval: 1 });
  gate.resolve();

  const [a, b] = await Promise.all([first, second]);
  const responses = [a, b].toSorted((x, y) => x.status - y.status);

  expect(responses.map((res) => res.status)).toEqual([200, 429]);
  expect(await errorOf(responses[1]!)).toBe('ip_cap');
  expect(grantTestXrp).toHaveBeenCalledOnce();

  readAccountGate.current = null;
  const third = await drip(testWallet(52).address, ip);
  expect(third.status).toBe(429);
  expect(await errorOf(third)).toBe('ip_cap');
});

// The reservation row stays with hash=null so the address cannot be paid twice if the timed-out transaction settles.
test('a timed-out grant keeps its reservation, so a retry is already_granted', async () => {
  const address = testWallet(70).address;
  grantTestXrp.mockRejectedValueOnce(new ClientError({ message: 'timed out', reason: 'timeout' }));

  expect((await drip(address)).status).toBe(500);
  expect(await db.select().from(faucetGrant)).toMatchObject([{ address, hash: null }]);

  const retry = await drip(address);

  expect(retry.status).toBe(409);
  expect(await errorOf(retry)).toBe('already_granted');
});

test('a refused grant frees its reservation', async () => {
  grantTestXrp.mockRejectedValueOnce(
    new ClientError({ message: 'tecUNFUNDED_PAYMENT', reason: 'rippled_error' }),
  );

  expect((await drip(testWallet(71).address)).status).toBe(500);
  expect(await db.select().from(faucetGrant)).toEqual([]);
});

test('resolveIpDrips falls back to IP_DRIPS on invalid input and clamps to DAILY_DRIPS', () => {
  expect(resolveIpDrips(undefined)).toBe(IP_DRIPS);
  expect(resolveIpDrips('')).toBe(IP_DRIPS);
  expect(resolveIpDrips('0')).toBe(IP_DRIPS);
  expect(resolveIpDrips('-5')).toBe(IP_DRIPS);
  expect(resolveIpDrips('abc')).toBe(IP_DRIPS);
  expect(resolveIpDrips('100')).toBe(100);
  expect(resolveIpDrips('999')).toBe(DAILY_DRIPS);
});
