import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { POST } from '../../../routes/api/relief-demo.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import { RELIEF_ROLES } from '../keys.ts';

const { env, onLedger } = vi.hoisted(() => ({
  env: { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' },
  onLedger: new Set<string>(),
}));

const [KEEPER_ROLE, KEEPER_ADDRESS] = RELIEF_ROLES.find(([name]) => name === 'keeper')!;

// Signed in as relief staff: refusals for other accounts are in reliefStaffRoute.test.ts.
vi.mock('void/auth', () => ({ requireAuth: () => ({ id: 'admin', role: 'admin' }) }));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env }));

// Each role is its public address from scenario.ts.
vi.mock('../keys.ts', async (original) => {
  const real = await original<typeof import('../keys.ts')>();

  return {
    ...real,
    reliefWallet: (_master: string, role: string) => ({
      address: real.RELIEF_ROLES.find(([name]) => name === role)![1],
      destroy: () => undefined,
    }),
  };
});

// The testnet ledger as account_info answers it: an account is there once the faucet has paid it.
vi.mock('../../xrpl/serverClient.ts', () => ({
  historyClient: () =>
    partialFake<
      { request: (method: string, params: { account: string }) => Promise<object> },
      RpcClient
    >({
      request: async (method, { account }) => {
        if (method === 'ledger_entry') {
          return { node: { ReserveBaseDrops: '1000000', ReserveIncrementDrops: '200000' } };
        }

        if (!onLedger.has(account)) {
          throw new Error('actNotFound');
        }

        return {
          account_data: { Balance: '100000000', OwnerCount: 0 },
          ledger_index: 1,
        };
      },
    }),
}));

const faucet = vi.fn(async (_url: string, init: RequestInit) => {
  onLedger.add(
    v.parse(v.object({ destination: v.string() }), JSON.parse(String(init.body))).destination,
  );

  return Response.json({});
});

// SAFETY: the request is handled by the route alone; Void's context adds members it never touches here.
const app = new Hono().post('/api/relief-demo', partialFake<typeof POST, Handler>(POST));

const openAccounts = (body: Record<string, boolean> = {}) =>
  app.request('/api/relief-demo', {
    body: JSON.stringify({ action: 'open-accounts', ...body }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const fundedDestinations = () =>
  faucet.mock.calls.map(([, init]) => JSON.parse(String(init.body)).destination);

beforeEach(() => {
  clearTables('relief_reservation');
  env.XRPL_NETWORK = 'xrpl:testnet';
  faucet.mockClear();
  onLedger.clear();

  for (const [role, address] of RELIEF_ROLES) {
    if (role !== KEEPER_ROLE) {
      onLedger.add(address);
    }
  }

  vi.stubGlobal('fetch', faucet);
});

test('a missing demo account is funded by the faucet once, and a second run sends nothing', async () => {
  const res = await openAccounts();

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({
    dryRun: false,
    hashes: [],
    opened: [{ address: KEEPER_ADDRESS, role: KEEPER_ROLE }],
  });
  expect(fundedDestinations()).toEqual([KEEPER_ADDRESS]);

  expect(await (await openAccounts()).json()).toMatchObject({ opened: [] });
  expect(faucet).toHaveBeenCalledOnce();
});

test('a dry run lists the missing demo account and asks the faucet for nothing', async () => {
  const res = await openAccounts({ dryRun: true });

  expect(await res.json()).toEqual({
    dryRun: true,
    hashes: [],
    opened: [{ address: KEEPER_ADDRESS, role: KEEPER_ROLE }],
  });
  expect(faucet).not.toHaveBeenCalled();
});
