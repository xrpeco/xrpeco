import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { post } from '../../../db/schema.ts';
import { GET, POST } from '../../../routes/api/posts.ts';
import { partialFake, signedMessage, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { CLOCK_SKEW_SECONDS } from '../../xrpl/anpi.ts';
import { photoHash } from '../photo.ts';
import { type PostFields, postMessage } from '../post.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: new Proxy({}, { get: () => 'e'.repeat(40) }) }));

const stored = vi.hoisted(() => new Array<string>());

vi.mock('void/storage', () => ({
  storage: {
    put: async (key: string) => {
      stored.push(key);
    },
  },
}));

const funded = vi.hoisted(() => new Set<string>());

vi.mock('../../xrpl/serverClient.ts', async () => {
  const { fakeLedger } = await import('../../test/fakes.ts');

  return {
    serverClient: () =>
      fakeLedger({
        account_info: ({ account = '' }) => {
          if (!funded.has(account)) {
            throw new Error('actNotFound');
          }

          return { account_data: { Balance: '10000000', OwnerCount: 0 }, ledger_index: 1 };
        },
      }).client,
  };
});

const wallet = testWallet(3);
const now = 1_795_000_000;

// SAFETY: the routes read only the request and answer with `c.json`; Void's context adds typed redirect overloads
// a bare Hono context lacks, and these handlers never redirect.
const app = new Hono()
  .get('/api/posts', partialFake<typeof GET, Handler>(GET))
  .post('/api/posts', partialFake<typeof POST, Handler>(POST));

const signed = (at: number) => {
  const fields: PostFields = {
    address: wallet.address,
    area: '',
    at,
    body: 'water please',
    kind: 'NEED',
    photo: '',
    prefecture: '',
  };

  return signedMessage(wallet, postMessage(fields));
};

const send = (at: number) =>
  app.request('/api/posts', {
    body: JSON.stringify(signed(at)),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const insert = (id: string, at: number) =>
  db.insert(post).values({
    address: wallet.address,
    at,
    body: id,
    id,
    kind: 'INFO',
    message: id,
    publicKey: 'k',
    signature: 's',
  });

const ids = async (query: string) => {
  const res = await app.request(`/api/posts?${query}`);

  expect(res.status).toBe(200);

  return v.parse(v.array(v.object({ id: v.string() })), await res.json()).map((row) => row.id);
};

beforeEach(() => {
  clearTables('post', 'deletion');
  vi.useFakeTimers({ now: now * 1000, toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

test('posts sharing a second keep one order across requests, newest id first', async () => {
  await insert('a', now - 10);
  await insert('c', now - 10);
  await insert('b', now - 10);
  await insert('z', now - 20);

  expect(await ids('limit=3')).toEqual(['c', 'b', 'a']);
  expect(await ids('limit=3')).toEqual(['c', 'b', 'a']);
});

test('`before` returns only strictly older posts, so the next page starts where the last ended', async () => {
  await insert('new', now - 10);
  await insert('mid', now - 20);
  await insert('old', now - 30);

  expect(await ids(`before=${now - 20}`)).toEqual(['old']);
  expect((await app.request('/api/posts?before=yesterday')).status).toBe(400);
});

test('a post dated past the clock-skew window answers 425 so the outbox keeps it', async () => {
  expect((await send(now + CLOCK_SKEW_SECONDS + 60)).status).toBe(425);
  expect((await send(now - 60)).status).toBe(200);
});

test('a forged signature is still a plain 400', async () => {
  const forged = { ...signed(now - 60), m: signed(now - 60).m.replace('water', 'fire') };

  const res = await app.request('/api/posts', {
    body: JSON.stringify(forged),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(res.status).toBe(400);
});

// A photo is up to 1.5 MB in R2 and a bare key costs nothing, so a stream of throwaway keys could fill the bucket.
test('a post with a photo needs a funded ledger account; the photo is not stored otherwise', async () => {
  const photo = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]);
  const base64 = btoa(String.fromCharCode(...photo));
  const fields: PostFields = {
    address: wallet.address,
    area: '',
    at: now,
    body: 'roof is gone',
    kind: 'INFO',
    photo: photoHash(photo),
    prefecture: '',
  };
  const sendPhoto = () =>
    app.request('/api/posts', {
      body: JSON.stringify({ ...signedMessage(wallet, postMessage(fields)), photo: base64 }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

  stored.length = 0;
  expect((await sendPhoto()).status).toBe(403);
  expect(stored).toEqual([]);

  funded.add(wallet.address);
  expect((await sendPhoto()).status).toBe(200);
  expect(stored).toEqual([`photos/${photoHash(photo)}`]);
  funded.clear();
});

// atob rejects a length of 4n+1, which used to surface as a 500 after the schema let it through.
test('a malformed photo is a 400', async () => {
  const res = await app.request('/api/posts', {
    body: JSON.stringify({
      ...signedMessage(
        wallet,
        postMessage({
          address: wallet.address,
          area: '',
          at: now,
          body: 'x',
          kind: 'INFO',
          photo: 'ab',
          prefecture: '',
        }),
      ),
      photo: 'a',
    }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(res.status).toBe(400);
});
