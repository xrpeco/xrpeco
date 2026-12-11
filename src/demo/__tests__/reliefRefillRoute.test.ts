import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { POST } from '../../../routes/api/relief-demo.ts';
import { reserveResident } from '../../relief/reservation.ts';
import { errorOf, partialFake } from '../../test/fakes.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import { REFILL_SLOT } from '../slots.ts';

const { env, refillDemo } = vi.hoisted(() => ({
  env: { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' as string | undefined },
  refillDemo: vi.fn<typeof import('../ops.ts').refillDemo>(),
}));

// Signed in as relief staff: refusals for other accounts are in reliefStaffRoute.test.ts.
vi.mock('void/auth', () => ({ requireAuth: () => ({ id: 'admin', role: 'admin' }) }));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env }));

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ({}) }));

vi.mock('../ops.ts', async (original) => ({
  ...(await original<typeof import('../ops.ts')>()),
  refillDemo,
}));

// SAFETY: the request is handled by the route alone; Void's context adds members it never touches here.
const app = new Hono().post('/api/relief-demo', partialFake<typeof POST, Handler>(POST));

const refill = (body: Record<string, boolean> = {}) =>
  app.request('/api/relief-demo', {
    body: JSON.stringify({ action: 'refill', ...body }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const refilled = {
  donors: [{ after: 20, id: 'global', incoming: 5, need: 12.5, now: 15 }],
  dryRun: false,
  hashes: ['H1'],
  ok: true as const,
  payments: [{ amountRlusd: 5, donorId: 'global' as const, householdId: 'hh-sato' }],
};

beforeEach(() => {
  clearTables('relief_reservation');
  env.XRPL_NETWORK = 'xrpl:testnet';
  refillDemo.mockReset();
  refillDemo.mockImplementation(async (_client, _master, { dryRun }: { dryRun: boolean }) => ({
    ...refilled,
    dryRun,
  }));
});

// One guard in front of every staff demo action: nothing is read, signed or written off testnet.
test.each([
  ['refill', 'xrpl:mainnet'],
  ['refill', undefined],
  ['prod-seed', 'xrpl:mainnet'],
  ['prod-seed', undefined],
  ['open-accounts', 'xrpl:mainnet'],
  ['open-accounts', undefined],
])('%s on network %s (not the server’s testnet) is refused with 403', async (action, network) => {
  env.XRPL_NETWORK = network;

  const res = await app.request('/api/relief-demo', {
    body: JSON.stringify({ action }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(res.status).toBe(403);
  expect(await errorOf(res)).toBe('testnet_only');
  expect(refillDemo).not.toHaveBeenCalled();
});

test('a refill answers with the sent hashes and each donor’s balance afterwards, and frees its slot', async () => {
  const res = await refill();

  expect(res.status).toBe(200);
  // `ok` is the helper's own flag; the answer is the rest.
  expect(await res.json()).toEqual({
    donors: refilled.donors,
    dryRun: false,
    hashes: ['H1'],
    payments: refilled.payments,
  });
  expect(await reserveResident(REFILL_SLOT)).not.toBeNull();
});

test('an open relief escrow stops the refill with 409', async () => {
  refillDemo.mockResolvedValue({ ok: false, reason: 'escrows_open' });

  const open = await refill();

  expect(open.status).toBe(409);
  expect(await errorOf(open)).toBe('escrows_open');
});

test('while one refill is running, a second one is told to wait and sends nothing', async () => {
  expect(await reserveResident(REFILL_SLOT)).not.toBeNull();

  const busy = await refill();

  expect(busy.status).toBe(409);
  expect(await errorOf(busy)).toBe('refill_busy');
  expect(refillDemo).not.toHaveBeenCalled();
});
