import { count, eq } from 'drizzle-orm';
import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import {
  anpi,
  campaign,
  campaignPayee,
  campaignUpdate,
  post,
  postReport,
  user,
} from '../../../db/schema.ts';
import { POST } from '../../../routes/api/relief-demo.ts';
import { reportSignature } from '../../campaign/proofName.ts';
import { reserveResident } from '../../relief/reservation.ts';
import { errorOf, partialFake } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { fundProdSeedLedger } from '../prodSeed.ts';
import { SEED_ANPI, SEED_BOXES, SEED_POSTS } from '../prodSeedData.ts';
import { PROD_SEED_SLOT } from '../slots.ts';

type TestEnv = { RELIEF_DEMO_SEED: string; XRPL_NETWORK?: string };

const { env } = vi.hoisted(() => {
  const value: TestEnv = { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' };

  return { env: value };
});

// Signed in as relief staff: refusals for other accounts are in reliefStaffRoute.test.ts.
vi.mock('void/auth', () => ({ requireAuth: () => ({ id: 'admin', role: 'admin' }) }));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env }));

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ({}) }));

// The ledger side talks to testnet; the rows it leads to are real.
vi.mock('../prodSeed.ts', async (original) => ({
  ...(await original<typeof import('../prodSeed.ts')>()),
  fundProdSeedLedger: vi.fn<typeof import('../prodSeed.ts').fundProdSeedLedger>(),
}));

// SAFETY: the request is handled by the route alone; Void's context adds members it never touches here.
const app = new Hono().post('/api/relief-demo', partialFake<typeof POST, Handler>(POST));

const seed = (body: Record<string, boolean> = {}) =>
  app.request('/api/relief-demo', {
    body: JSON.stringify({ action: 'prod-seed', ...body }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const rows = async () => ({
  anpi: (await db.select({ n: count() }).from(anpi))[0].n,
  boxes: (await db.select({ n: count() }).from(campaign))[0].n,
  payees: (await db.select({ n: count() }).from(campaignPayee))[0].n,
  posts: (await db.select({ n: count() }).from(post))[0].n,
  reports: (await db.select({ n: count() }).from(campaignUpdate))[0].n,
  users: (await db.select({ n: count() }).from(user))[0].n,
});

const none = { anpi: 0, boxes: 0, payees: 0, posts: 0, reports: 0, users: 0 };

const PAYOUT = 'A'.repeat(64);

const reportsOf = (campaignId: string) =>
  db.query.campaignUpdate.findMany({ where: eq(campaignUpdate.campaignId, campaignId) });

beforeEach(() => {
  clearTables(
    'anpi',
    'campaign',
    'campaign_ledger',
    'campaign_payee',
    'campaign_update',
    'ledger_flow',
    'post',
    'post_report',
    'relief_reservation',
    'rlusd_flow',
    'user',
  );
  env.XRPL_NETWORK = 'xrpl:testnet';
  vi.mocked(fundProdSeedLedger).mockReset();
  vi.mocked(fundProdSeedLedger).mockResolvedValue({
    citations: {},
    complete: true,
    hashes: ['H1'],
  });
});

test('running it twice leaves the same rows, every post marked 【デモ】', async () => {
  const first = await seed();

  expect(first.status).toBe(200);

  const once = await rows();

  expect(once).toMatchObject({ boxes: SEED_BOXES.length, posts: SEED_POSTS.length });

  await seed();

  expect(await rows()).toEqual(once);

  const bodies = (await db.select({ body: post.body }).from(post)).map(({ body }) => body);

  expect(bodies.every((body) => body.startsWith('【デモ】'))).toBe(true);
});

// Seed data changes (a coordinate moved off the sea): the post comes back under a new id, and the old one must go.
test('a seed post signed from older seed data is replaced, with the reports on it', async () => {
  await seed();

  const [first] = await db.select({ id: post.id }).from(post).limit(1);
  const OLD = 'F'.repeat(64);

  await db.update(post).set({ id: OLD }).where(eq(post.id, first.id));
  await db.insert(postReport).values({ at: 1, postId: OLD, reporter: 'r1' });

  await seed();

  const ids = (await db.select({ id: post.id }).from(post)).map(({ id }) => id);

  expect(ids).toHaveLength(SEED_POSTS.length);
  expect(ids).toContain(first.id);
  expect(ids).not.toContain(OLD);
  expect(await db.select().from(postReport)).toEqual([]);
});

test('while the ledger is not finished no row is written', async () => {
  vi.mocked(fundProdSeedLedger).mockResolvedValueOnce({ complete: false, hashes: ['H1'] });

  const partial = await seed();

  expect(await partial.json()).toMatchObject({ seed: { complete: false } });
  expect(await rows()).toEqual(none);
});

test('every seed report is signed by its box key, and a report gains the payout it cites once the ledger shows it', async () => {
  await seed();

  const [box] = await db
    .select({ account: campaign.account })
    .from(campaign)
    .where(eq(campaign.id, 'amakusa-meals'));

  expect(
    (await reportsOf('amakusa-meals')).find(({ id }) => id === 'amakusa-meals-2'),
  ).toMatchObject({
    txHashes: [],
  });

  vi.mocked(fundProdSeedLedger).mockResolvedValue({
    citations: { 'amakusa-meals-2': PAYOUT },
    complete: true,
    hashes: [],
  });
  await seed();
  // Pinned in between by crons/_reports.ts: a run that changes nothing keeps the pin.
  await db
    .update(campaignUpdate)
    .set({ cid: 'bafy-pinned' })
    .where(eq(campaignUpdate.id, 'amakusa-meals-2'));
  await seed();

  const reports = await reportsOf('amakusa-meals');

  expect(reports.find(({ id }) => id === 'amakusa-meals-2')).toMatchObject({
    cid: 'bafy-pinned',
    txHashes: [PAYOUT],
  });
  expect(
    reports.map((row) => reportSignature({ ...row, campaignId: 'amakusa-meals' }, box.account)),
  ).toEqual(reports.map(() => 'checked'));
});

test('a dry run sends and writes nothing', async () => {
  const res = await seed({ dryRun: true });

  const { seed: plan } = v.parse(
    v.object({
      seed: v.object({
        dryRun: v.literal(true),
        plan: v.object({
          accounts: v.array(v.unknown()),
          anpi: v.number(),
          boxes: v.number(),
          posts: v.number(),
        }),
      }),
    }),
    await res.json(),
  );

  expect(plan.plan).toMatchObject({ boxes: SEED_BOXES.length, posts: SEED_POSTS.length });
  expect(fundProdSeedLedger).not.toHaveBeenCalled();
  expect(plan.plan).toMatchObject({ anpi: SEED_ANPI.length });
  expect(await rows()).toEqual(none);
});

test('undo removes its own boxes and posts, but not someone else’s box with the same id, nor real boxes of a seed owner', async () => {
  await db.insert(user).values({
    createdAt: new Date(),
    email: 'other@example.com',
    id: 'someone-else',
    name: 'Someone',
    updatedAt: new Date(),
  });

  await db.insert(campaign).values({
    account: 'rOTHER',
    id: 'amakusa-meals',
    kind: 'RELIEF',
    ownerId: 'someone-else',
    title: 'Not ours',
  });

  await seed();
  // Its reports would carry our box key's signature, which fails against its account.
  expect(await reportsOf('amakusa-meals')).toEqual([]);
  expect(
    await db.select().from(campaignPayee).where(eq(campaignPayee.campaignId, 'amakusa-meals')),
  ).toEqual([]);

  // A real box made later under a seed owner's login.
  await db.insert(campaign).values({
    account: 'rREAL',
    id: 'real-box',
    kind: 'RELIEF',
    ownerId: 'prod-seed-organizer',
    title: 'Real',
  });

  const res = await seed({ undo: true });

  expect(res.status).toBe(200);
  expect(await res.json()).toMatchObject({
    seed: {
      removed: { anpi: SEED_ANPI.length, boxes: SEED_BOXES.length - 1, posts: SEED_POSTS.length },
    },
  });

  const left = (await db.select({ id: campaign.id }).from(campaign)).map(({ id }) => id).toSorted();

  expect(left).toEqual(['amakusa-meals', 'real-box']);
  expect(
    (
      await db
        .select({ ownerId: campaign.ownerId })
        .from(campaign)
        .where(eq(campaign.id, 'amakusa-meals'))
    )[0].ownerId,
  ).toBe('someone-else');
  expect(await rows()).toMatchObject({ anpi: 0, posts: 0 });
  // Deleting the seed users would take real boxes with them (ownerId cascades).
  expect((await rows()).users).toBe(3);
});

test('while one run is in progress a second is told to wait and sends nothing', async () => {
  expect(await reserveResident(PROD_SEED_SLOT)).not.toBeNull();

  const busy = await seed();

  expect(busy.status).toBe(409);
  expect(await errorOf(busy)).toBe('prod_seed_busy');
  expect(fundProdSeedLedger).not.toHaveBeenCalled();
});
