import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { loader } from '../../../pages/tx/[hash].server.ts';
import { partialFake } from '../../test/fakes.ts';

vi.mock('void/env', () => ({ env: { XRPL_NETWORK: 'xrpl:testnet' } }));

// What the full-history node answers over JSON-RPC; set per test. `null` = the node cannot be reached.
let answer: null | object = null;

// Void's loader is called with its context; the test only needs the Hono part it reads.
// SAFETY: the loader reads only the path parameter, sets a status and answers with props or `c.notFound()`.
const page = partialFake<typeof loader, Handler>(loader);

const app = new Hono().get('/tx/:hash', async (c, next) => {
  const answer: unknown = await page(c, next);

  return v.is(v.instance(Response), answer) ? answer : c.json(answer);
});

const HASH = 'A'.repeat(64);

beforeEach(() => {
  answer = null;
  vi.stubGlobal('fetch', async () => {
    if (answer === null) {
      throw new TypeError('fetch failed');
    }

    return Response.json({ result: answer });
  });
});

test('a hash the ledger does not know is a 404, and the page is still rendered', async () => {
  // Clio's and rippled's answer for a hash they do not have.
  answer = { error: 'txnNotFound', error_message: 'Transaction not found.', status: 'error' };

  const res = await app.request(`/tx/${HASH}`);

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ hash: HASH });
});

test('a transaction the node knows, validated or still pending, is a 200 page', async () => {
  answer = { Account: 'rA', TransactionType: 'Payment', status: 'success', validated: false };

  const res = await app.request(`/tx/${HASH}`);

  expect(res.status).toBe(200);
});

test('an unreachable node does not turn into a 404', async () => {
  const res = await app.request(`/tx/${HASH}`);

  expect(res.status).toBe(200);
});

test('a malformed hash is a 404 without asking the ledger', async () => {
  const res = await app.request('/tx/not-a-hash');

  expect(res.status).toBe(404);
});
