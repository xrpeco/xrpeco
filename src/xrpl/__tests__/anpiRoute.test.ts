import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { anpi } from '../../../db/schema.ts';
import { DELETE, POST } from '../../../routes/api/anpi.ts';
import { type DeletionFields, deletionMessage } from '../../social/deletion.ts';
import { errorOf, partialFake, signedMessage, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { type AnpiFields, anpiMessage } from '../anpi.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: new Proxy({}, { get: () => 'e'.repeat(40) }) }));

const wallet = testWallet(3);
const now = 1_795_000_000;

// Void's guide keeps tests out of routes/, where they would become routes; the route is mounted on a bare Hono app.
// SAFETY: the route reads only the request and answers with `c.json`; Void's context adds typed redirect overloads
// a bare Hono context lacks, and this handler never redirects.
const app = new Hono()
  .post('/api/anpi', partialFake<typeof POST, Handler>(POST))
  .delete('/api/anpi', partialFake<typeof DELETE, Handler>(DELETE));

const signed = (fields: Omit<AnpiFields, 'address'>) =>
  signedMessage(wallet, anpiMessage({ address: wallet.address, ...fields }));

const send = (body: { k: string; m: string; s: string }, method = 'POST') =>
  app.request('/api/anpi', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method,
  });

const stored = () => db.select({ at: anpi.at, note: anpi.note, status: anpi.status }).from(anpi);

const atHall = signed({ at: now - 60, note: '公民館にいます', status: 'SAFE' });

beforeEach(() => {
  clearTables('anpi', 'deletion');
  vi.useFakeTimers({ now: now * 1000, toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

test('a signed safety report is stored', async () => {
  const res = await send(atHall);

  expect(res.status).toBe(200);
  expect(await stored()).toEqual([{ at: now - 60, note: '公民館にいます', status: 'SAFE' }]);
});

test('a report whose signature does not match is refused and nothing is stored', async () => {
  const res = await send({ ...atHall, m: atHall.m.replace('公民館', '体育館') });

  expect(res.status).toBe(400);
  expect(await stored()).toEqual([]);
});

// Relatives read the newest word; a copy of an older report sent again must not take its place.
// The phone of the older one must hear it was not kept: an `ok` would make its outbox drop it as sent.
test('a newer report replaces the stored one and a replayed older one is refused', async () => {
  await send(atHall);
  await send(signed({ at: now, note: '体育館に移動しました', status: 'EVACUATED' }));
  const older = await send(atHall);

  expect(older.status).toBe(400);
  expect(await errorOf(older)).toBe('older_than_stored');

  expect(await stored()).toEqual([{ at: now, note: '体育館に移動しました', status: 'EVACUATED' }]);
});

const deletion = (fields: Partial<DeletionFields>) =>
  signedMessage(
    wallet,
    deletionMessage({
      address: wallet.address,
      at: now,
      id: wallet.address,
      kind: 'anpi',
      ...fields,
    }),
  );

test('a signed deletion removes the stored report', async () => {
  await send(atHall);
  const res = await send(deletion({}), 'DELETE');

  expect(res.status).toBe(200);
  expect(await stored()).toEqual([]);
});

test.each([
  ['a deletion of another kind', () => deletion({ kind: 'post' })],
  [
    'a deletion whose signature does not match',
    () => {
      const body = deletion({});

      return { ...body, m: body.m.replace(String(now), String(now - 1)) };
    },
  ],
])('%s is refused and the report stays', async (_label, body) => {
  await send(atHall);
  const res = await send(body(), 'DELETE');

  expect(res.status).toBe(400);
  expect(await stored()).toEqual([{ at: now - 60, note: '公民館にいます', status: 'SAFE' }]);
});
