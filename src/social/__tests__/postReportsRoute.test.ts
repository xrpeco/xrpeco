import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { AuthUser } from 'void/auth';
import { eq } from 'void/db';
import { post, postReport, postReview } from '../../../db/schema.ts';
import { GET, POST, PUT } from '../../../routes/api/post-reports.ts';
import { GET as listPosts } from '../../../routes/api/posts.ts';
import { errorOf, fakeLedger, partialFake, signedMessage, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { CLOCK_SKEW_SECONDS } from '../../xrpl/anpi.ts';
import { reportMessage } from '../report.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: new Proxy({}, { get: () => undefined }) }));

vi.mock('void/storage', () => ({ storage: {} }));

const author = testWallet(1);
const reporters = [testWallet(2), testWallet(3), testWallet(4)];
const now = 1_795_000_000;
const POST_ID = 'A'.repeat(64);

const funded = new Set(reporters.map((wallet) => wallet.address));
let onAccountInfo: (() => void) | undefined;

const ledger = fakeLedger({
  account_info: ({ account = '' }) => {
    if (!funded.has(account)) {
      throw new Error('actNotFound');
    }

    onAccountInfo?.();

    return { account_data: { Balance: '10000000', OwnerCount: 0 }, ledger_index: 1 };
  },
});

vi.mock('../../xrpl/serverClient.ts', () => ({ serverClient: () => ledger.client }));

type Account = Pick<AuthUser, 'emailVerified' | 'id' | 'role'>;

// SAFETY: the routes read the request, `c.get('user')` and `c.json`; Void's context adds typed redirect overloads a
// bare Hono context lacks, and these handlers never redirect.
const appAs = (user: Account | null) =>
  new Hono<{ Variables: { user: Account | null } }>()
    .use(async (c, next) => {
      c.set('user', user);
      await next();
    })
    .get('/api/posts', partialFake<typeof listPosts, Handler>(listPosts))
    .get('/api/post-reports', partialFake<typeof GET, Handler>(GET))
    .post('/api/post-reports', partialFake<typeof POST, Handler>(POST))
    .put('/api/post-reports', partialFake<typeof PUT, Handler>(PUT));

const visitor = appAs(null);
const staff = appAs({ emailVerified: true, id: 'staff-1', role: 'staff' });

const json = (method: string, body: unknown) => ({
  body: JSON.stringify(body),
  headers: { 'content-type': 'application/json' },
  method,
});

const report = (wallet = reporters[0], { at = now, postId = POST_ID } = {}) =>
  visitor.request(
    '/api/post-reports',
    json('POST', signedMessage(wallet, reportMessage({ address: wallet.address, at, postId }))),
  );

const trustOfPost = async () => {
  const res = await visitor.request('/api/posts');
  const [row] = v.parse(
    v.array(
      v.object({
        reports: v.number(),
        trust: v.object({ flags: v.array(v.string()), level: v.string(), score: v.number() }),
      }),
    ),
    await res.json(),
  );

  return row;
};

beforeEach(async () => {
  clearTables('post', 'post_report', 'post_review');
  vi.useFakeTimers({ now: now * 1000, toFake: ['Date'] });

  await db.insert(post).values({
    address: author.address,
    at: now - 60,
    body: '給水所は公民館です',
    id: POST_ID,
    kind: 'INFO',
    message: 'm',
    publicKey: 'k',
    signature: 's',
  });
});

afterEach(() => {
  onAccountInfo = undefined;
  vi.useRealTimers();
});

test('a wallet counts once however often it reports; another wallet adds one', async () => {
  expect(await (await report()).json()).toEqual({ ok: true, reports: 1 });
  expect(await (await report()).json()).toEqual({ ok: true, reports: 1 });
  expect(await (await report(reporters[1])).json()).toEqual({ ok: true, reports: 2 });
});

test('the author cannot report their own post, and an unknown post is 404', async () => {
  const own = await report(author);

  expect(own.status).toBe(409);
  expect(await errorOf(own)).toBe('own post');
  expect((await report(reporters[0], { postId: 'B'.repeat(64) })).status).toBe(404);
});

test('a key with no funded ledger account cannot report, so throwaway keys cannot add reports', async () => {
  const throwaway = testWallet(9);
  const res = await report(throwaway);

  expect(res.status).toBe(403);
  expect(await errorOf(res)).toBe('unfunded reporter');
  expect(await (await report()).json()).toEqual({ ok: true, reports: 1 });
});

test('a stale or forged report is refused', async () => {
  expect((await report(reporters[0], { at: now - CLOCK_SKEW_SECONDS - 1 })).status).toBe(400);

  const forged = signedMessage(
    reporters[1],
    reportMessage({ address: reporters[0].address, at: now, postId: POST_ID }),
  );

  expect((await visitor.request('/api/post-reports', json('POST', forged))).status).toBe(400);
});

test('three reports mark a post for caution; staff dismissal clears it, confirmation flags it', async () => {
  await report(reporters[0]);
  await report(reporters[1]);
  expect((await trustOfPost()).trust.level).toBe('unverified');

  await report(reporters[2]);
  const reported = await trustOfPost();

  expect(reported.reports).toBe(3);
  expect(reported.trust.level).toBe('caution');
  // 70 for a plain post, 10 less per report.
  expect(reported.trust.score).toBe(40);

  await staff.request('/api/post-reports', json('PUT', { postId: POST_ID, verdict: 'dismissed' }));
  expect((await trustOfPost()).trust.level).toBe('unverified');

  await staff.request('/api/post-reports', json('PUT', { postId: POST_ID, verdict: 'confirmed' }));
  expect((await trustOfPost()).trust.level).toBe('flagged');
});

test('only staff see the review queue and decide; a decided post leaves the queue', async () => {
  await report();

  expect((await visitor.request('/api/post-reports')).status).toBe(401);
  expect(
    (await appAs({ emailVerified: true, id: 'u', role: 'user' }).request('/api/post-reports'))
      .status,
  ).toBe(403);
  expect(
    (
      await visitor.request(
        '/api/post-reports',
        json('PUT', { postId: POST_ID, verdict: 'confirmed' }),
      )
    ).status,
  ).toBe(401);

  const queue = async () =>
    v.parse(
      v.object({ posts: v.array(v.object({ id: v.string(), reports: v.number() })) }),
      await (await staff.request('/api/post-reports')).json(),
    ).posts;

  expect(await queue()).toEqual([{ id: POST_ID, reports: 1 }]);

  await staff.request('/api/post-reports', json('PUT', { postId: POST_ID, verdict: 'dismissed' }));
  expect(await queue()).toEqual([]);
});

test('deleting a post cascades to its reports and review', async () => {
  await report(reporters[0]);
  await staff.request('/api/post-reports', json('PUT', { postId: POST_ID, verdict: 'confirmed' }));

  await db.delete(post).where(eq(post.id, POST_ID));

  expect(await db.select().from(postReport)).toEqual([]);
  expect(await db.select().from(postReview)).toEqual([]);
});

test('reporting a post deleted mid-request returns 404 and leaves no orphan', async () => {
  onAccountInfo = () => {
    clearTables('post');
  };

  const res = await report(reporters[0]);

  expect(res.status).toBe(404);
  expect(await errorOf(res)).toBe('no such post');
  expect(await db.select().from(postReport)).toEqual([]);
});
