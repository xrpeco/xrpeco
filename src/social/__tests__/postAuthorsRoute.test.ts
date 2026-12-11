import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { post } from '../../../db/schema.ts';
import { GET, POST } from '../../../routes/api/post-authors.ts';
import { GET as listPosts } from '../../../routes/api/posts.ts';
import { partialFake, signedMessage, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { CLOCK_SKEW_SECONDS } from '../../xrpl/anpi.ts';
import { authorMessage } from '../author.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: new Proxy({}, { get: () => undefined }) }));

vi.mock('void/storage', () => ({ storage: {} }));

const author = testWallet(1);
const other = testWallet(2);
const now = 1_795_000_000;

// SAFETY: the routes read only the request and answer with `c.json`; Void's context adds typed redirect overloads
// a bare Hono context lacks, and these handlers never redirect.
const app = new Hono()
  .get('/api/posts', partialFake<typeof listPosts, Handler>(listPosts))
  .get('/api/post-authors', partialFake<typeof GET, Handler>(GET))
  .post('/api/post-authors', partialFake<typeof POST, Handler>(POST));

const choose = (open: boolean, { at = now, signer = author } = {}) =>
  app.request('/api/post-authors', {
    body: JSON.stringify(
      signedMessage(signer, authorMessage({ address: author.address, at, public: open })),
    ),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const isPublic = async () =>
  v.parse(
    v.object({ public: v.boolean() }),
    await (await app.request(`/api/post-authors?address=${author.address}`)).json(),
  ).public;

const authorPublic = async () => {
  const [row] = v.parse(
    v.array(v.object({ authorPublic: v.boolean() })),
    await (await app.request('/api/posts')).json(),
  );

  return row.authorPublic;
};

beforeEach(async () => {
  clearTables('post', 'public_author');
  vi.useFakeTimers({ now: now * 1000, toFake: ['Date'] });

  await db.insert(post).values({
    address: author.address,
    at: now - 60,
    body: '給水所は公民館です',
    id: 'A'.repeat(64),
    kind: 'INFO',
    message: 'm',
    publicKey: 'k',
    signature: 's',
  });
});

afterEach(() => {
  vi.useRealTimers();
});

test('an author is private until they sign a choice to go public, and their posts say so', async () => {
  expect(await isPublic()).toBe(false);
  expect(await authorPublic()).toBe(false);

  expect((await choose(true)).status).toBe(200);
  expect(await isPublic()).toBe(true);
  expect(await authorPublic()).toBe(true);

  await choose(false, { at: now + 1 });
  expect(await isPublic()).toBe(false);
  expect(await authorPublic()).toBe(false);
});

test('only the author can choose, and only with a fresh signature', async () => {
  expect((await choose(true, { signer: other })).status).toBe(400);
  expect((await choose(true, { at: now - CLOCK_SKEW_SECONDS - 1 })).status).toBe(400);
  expect(await isPublic()).toBe(false);
});

// A copy of an earlier "public" sent after the author went private must not make them public again.
test('a choice signed before the stored one is ignored', async () => {
  await choose(true, { at: now - 60 });
  await choose(false, { at: now });
  await choose(true, { at: now - 30 });

  expect(await isPublic()).toBe(false);
});
