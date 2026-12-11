import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { encodeSeed } from 'xrp-dev/address';
import type { RpcClient } from 'xrp-dev/client';
import { GET } from '../../../routes/api/health.ts';
import { fakeLedger, partialFake } from '../../test/fakes.ts';
import { rippleTime } from '../../xrpl/rippleTime.ts';

const { bindings, ledger } = vi.hoisted(() => ({
  bindings: { kvDown: false },
  // SAFETY: every test sets the client in beforeEach before the route runs.
  ledger: { current: undefined as RpcClient | undefined },
}));

const SEED = encodeSeed(new Uint8Array(16).fill(77), 'ed25519');
const NOW = new Date('2026-12-09T03:00:00Z');

vi.mock('void/db', () => import('../../test/voidDb.ts'));
vi.mock('void/kv', () => ({
  kv: { get: async () => (bindings.kvDown ? Promise.reject(new Error('kv down')) : null) },
}));
vi.mock('void/storage', () => ({ storage: { head: async () => null } }));
vi.mock('void/env', () => ({
  env: {
    AI_PROVIDER: 'workers-ai',
    XRPL_FAUCET_SEED: encodeSeed(new Uint8Array(16).fill(77), 'ed25519'),
    XRPL_NETWORK: 'xrpl:testnet',
  },
}));
vi.mock('../../xrpl/serverClient.ts', () => ({ serverClient: () => ledger.current }));

// SAFETY: the handler reads nothing from the context beyond answering JSON.
const app = new Hono().get('/api/health', partialFake<typeof GET, Handler>(GET));

const nodeUp = () =>
  fakeLedger({
    account_info: () => ({
      account_data: { Balance: '1000000000000', Flags: 0, OwnerCount: 0, Sequence: 1 },
      ledger_index: 100,
    }),
    ledger: () => ({ ledger: { close_time: rippleTime(NOW) - 3, ledger_index: 100 } }),
  }).client;

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  bindings.kvDown = false;
  ledger.current = nodeUp();
});

afterEach(() => {
  vi.useRealTimers();
});

test('a readable ledger answers 200 up, never cached, and the faucet seed stays out of the body', async () => {
  const res = await app.request('/api/health');
  const body = await res.text();

  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(JSON.parse(body)).toMatchObject({
    ledger: 100,
    network: 'xrpl:testnet',
    ok: true,
    status: 'up',
  });
  expect(body).not.toContain(SEED);
});

test('a failed binding is 200 degraded and names the binding', async () => {
  bindings.kvDown = true;

  const res = await app.request('/api/health');

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({ ok: true, status: 'degraded', warnings: ['kv_down'] });
});

test('an unreadable ledger is 503 down', async () => {
  ledger.current = fakeLedger({}).client;

  const res = await app.request('/api/health');

  expect(res.status).toBe(503);
  expect(await res.json()).toMatchObject({
    ok: false,
    problems: ['ledger_unreachable'],
    status: 'down',
  });
});
