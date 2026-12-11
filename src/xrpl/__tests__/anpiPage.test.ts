import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { anpi } from '../../../db/schema.ts';
import { loader } from '../../../pages/anpi/[address].server.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// Void answers a loader's object as page props; here it is sent as JSON so the test can read it.
// SAFETY: the loader reads only the path parameter and answers with an object or `c.notFound()`; Void's context adds
// typed redirect overloads a bare Hono context lacks, and this loader never redirects.
const page = partialFake<typeof loader, Handler>(loader);

const app = new Hono().get('/anpi/:address', async (c, next) => {
  const answer: unknown = await page(c, next);

  return v.is(v.instance(Response), answer) ? answer : c.json(answer);
});

const wallet = testWallet(5);

beforeEach(() => {
  clearTables('anpi');
});

test('a person page shows the stored report for a ledger address', async () => {
  await db.insert(anpi).values({
    address: wallet.address,
    at: 1_795_000_000,
    message: 'm',
    note: '公民館にいます',
    publicKey: 'k',
    signature: 's',
    status: 'SAFE',
  });

  const res = await app.request(`/anpi/${wallet.address}`);

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    address: wallet.address,
    report: { note: '公民館にいます', status: 'SAFE' },
  });
});

test('a path that is not a ledger address is not found, not an empty person page', async () => {
  const res = await app.request('/anpi/not-an-address');

  expect(res.status).toBe(404);
});
