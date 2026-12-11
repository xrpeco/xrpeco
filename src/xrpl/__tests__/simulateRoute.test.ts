import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { POST } from '../../../routes/api/simulate.ts';
import { fakeLedger, partialFake, testWallet } from '../../test/fakes.ts';

// SAFETY: every test sets the client in beforeEach before the route runs.
const { ledger } = vi.hoisted(() => ({ ledger: { current: undefined as RpcClient | undefined } }));

vi.mock('../serverClient.ts', () => ({ serverClient: () => ledger.current }));
vi.mock('void/env', () => ({ env: { XRPL_NETWORK: 'xrpl:testnet' } }));

// SAFETY: the handler reads the validated body.
const app = new Hono().post('/api/simulate', partialFake<typeof POST, Handler>(POST));

const simulate = (body: unknown) =>
  app.request('/api/simulate', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const account = testWallet(1).address;

beforeEach(() => {
  ledger.current = fakeLedger({
    simulate: () => ({
      engine_result: 'tesSUCCESS',
      engine_result_message: 'ok',
      tx_json: { Fee: '10' },
    }),
  }).client;
});

test('a dry run answers the network and the outcome, never cached', async () => {
  const res = await simulate({ tx: { Account: account, TransactionType: 'AccountSet' } });

  expect(res.headers.get('cache-control')).toBe('no-store');
  expect(await res.json()).toMatchObject({
    applied: false,
    engineResult: 'tesSUCCESS',
    network: 'xrpl:testnet',
    wouldSucceed: true,
  });
});

test.each([
  ['no tx', {}],
  ['a bad account', { tx: { Account: 'rNotAnAddress', TransactionType: 'Payment' } }],
  ['a one-letter type', { tx: { Account: account, TransactionType: 'P' } }],
])('%s is refused before the node is asked', async (_name, body) => {
  const fake = fakeLedger({});
  ledger.current = fake.client;

  expect((await simulate(body)).status).toBe(400);
  expect(fake.calls).toEqual([]);
});
