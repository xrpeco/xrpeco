import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { POST as demoPost } from '../../../routes/api/relief-demo.ts';
import { POST } from '../../../routes/api/relief-ledger.ts';
import { partialFake } from '../../test/fakes.ts';
import type { findHousehold as realFindHousehold } from '../engine.ts';

const {
  createGrantEscrows,
  createTopUpEscrow,
  findHousehold,
  issueEligibility,
  readReliefGrants,
  refillDemo,
  revokeOrRequestCosign,
} = vi.hoisted(() => ({
  createGrantEscrows: vi.fn<typeof import('../ledger.ts').createGrantEscrows>(),
  createTopUpEscrow: vi.fn<typeof import('../ledger.ts').createTopUpEscrow>(),
  findHousehold: vi.fn<typeof realFindHousehold>(),
  issueEligibility: vi.fn<typeof import('../ledger.ts').issueEligibility>(),
  readReliefGrants: vi.fn<typeof import('../ledger.ts').readReliefGrants>(),
  refillDemo: vi.fn<typeof import('../../demo/ops.ts').refillDemo>(),
  revokeOrRequestCosign: vi.fn<typeof import('../cosign.ts').revokeOrRequestCosign>(),
}));

vi.mock('void/db', () => ({ db: {}, inArray: () => null }));

vi.mock('void/env', () => ({
  env: { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' },
}));

vi.mock('../ledger.ts', async (original) => ({
  ...(await original<typeof import('../ledger.ts')>()),
  createGrantEscrows,
  createTopUpEscrow,
  issueEligibility,
  readReliefGrants,
}));

// Every scenario household is on the register; a test swaps in one that is not.
vi.mock('../engine.ts', async (original) => {
  const real = await original<typeof import('../engine.ts')>();
  findHousehold.mockImplementation(real.findHousehold);

  return { ...real, findHousehold };
});

vi.mock('../../demo/ops.ts', async (original) => ({
  ...(await original<typeof import('../../demo/ops.ts')>()),
  refillDemo,
}));

vi.mock('../cosign.ts', async (original) => ({
  ...(await original<typeof import('../cosign.ts')>()),
  revokeOrRequestCosign,
}));

// A bare Hono app with the session user set the way Void's auth middleware sets it.
// SAFETY: the guard reads only `c.get('user')`; the refill and claim paths read nothing else Void adds to the context.
const appAs = (role: string) =>
  new Hono<{ Variables: { user: { id: string; role: string } } }>()
    .use(async (c, next) => {
      c.set('user', { id: 'u1', role });
      await next();
    })
    .post('/api/relief-ledger', partialFake<typeof POST, Handler>(POST))
    .post('/api/relief-demo', partialFake<typeof demoPost, Handler>(demoPost));

type LedgerAction = { action: string } & Record<string, boolean | string>;

const send = (role: string, body: LedgerAction) =>
  appAs(role).request(body.action === 'refill' ? '/api/relief-demo' : '/api/relief-ledger', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

beforeEach(() => {
  vi.clearAllMocks();
  refillDemo.mockResolvedValue({ donors: [], dryRun: true, hashes: [], ok: true, payments: [] });
  readReliefGrants.mockResolvedValue({ complete: true, grants: [] });
});

test.each<[LedgerAction, string]>([
  [{ action: 'escrow', householdId: 'hh-sato' }, 'staff_only'],
  [{ action: 'credential', householdId: 'hh-sato' }, 'staff_only'],
  [{ action: 'code', createHash: 'A'.repeat(64) }, 'staff_only'],
  [{ action: 'topup', householdId: 'hh-sato' }, 'staff_only'],
  [{ action: 'aftershock', householdId: 'hh-sato' }, 'staff_only'],
  [{ action: 'revokeProxy', proxy: 'rpLWmoTKfmRLHoEZz4B9SDGHJFKa4ccjtG' }, 'staff_only'],
  [{ action: 'refill' }, 'admin_only'],
])('an ordinary signed-in account cannot run %j with the relief keys', async (body, error) => {
  const res = await send('user', body);

  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error });
  expect(createGrantEscrows).not.toHaveBeenCalled();
  expect(createTopUpEscrow).not.toHaveBeenCalled();
  expect(issueEligibility).not.toHaveBeenCalled();
  expect(refillDemo).not.toHaveBeenCalled();
  expect(readReliefGrants).not.toHaveBeenCalled();
  expect(revokeOrRequestCosign).not.toHaveBeenCalled();
});

// The route evaluates the household itself: the browser never chooses who is paid.
test('staff asking for a household the register does not know is refused with 404 before any money moves', async () => {
  const res = await send('staff', { action: 'escrow', householdId: 'hh-nobody' });

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: 'unknown_household' });
  expect(createGrantEscrows).not.toHaveBeenCalled();
});

test.each(['escrow', 'topup'])(
  'staff asking %s for a household that is not eligible is refused with 422 before any money moves',
  async (action) => {
    const sato = findHousehold('hh-sato')!;
    findHousehold.mockReturnValueOnce({ ...sato, mockGovId: 'LIVE-13107-ABCDEF' });

    const res = await send('staff', { action, householdId: 'hh-sato' });

    expect(res.status).toBe(422);
    expect(await res.json()).toEqual({ error: 'not_eligible' });
    expect(createGrantEscrows).not.toHaveBeenCalled();
    expect(createTopUpEscrow).not.toHaveBeenCalled();
  },
);

test('an admin can run the refill action', async () => {
  const res = await send('admin', { action: 'refill', dryRun: true });

  expect(res.status).toBe(200);
});

test('claiming stays open to a household without staff rights', async () => {
  const res = await send('user', {
    action: 'claim',
    createHash: 'A'.repeat(64),
    fulfillment: 'A0'.repeat(18),
  });

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'not_claimable' });
});

// Void's guide keeps tests out of routes/; a bare Hono app has no signed-in user at all.
// SAFETY: these requests are refused before the handler touches anything Void adds to the context.
const signedOut = new Hono().post('/api/relief-ledger', partialFake<typeof POST, Handler>(POST));

const sendSignedOut = (body: LedgerAction) =>
  signedOut.request('/api/relief-ledger', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

test.each<[LedgerAction, ReturnType<typeof vi.fn>]>([
  [{ action: 'escrow', householdId: 'hh-sato' }, createGrantEscrows],
  [{ action: 'credential', householdId: 'hh-sato' }, issueEligibility],
])('signed out, %j is refused with 401 and nothing is signed', async (body, signer) => {
  const res = await sendSignedOut(body);

  expect(res.status).toBe(401);
  expect(signer).not.toHaveBeenCalled();
});
