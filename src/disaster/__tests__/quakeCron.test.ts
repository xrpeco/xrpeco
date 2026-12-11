import { readFileSync } from 'node:fs';
import { eq } from 'drizzle-orm';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { releaseQuakeBoxes } from '../../../crons/_quake.ts';
import { campaign } from '../../../db/schema.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { quakeHistory } from '../quake.ts';

type Box = { account: string; id: string; note: string };

const { backfill } = vi.hoisted(() => ({
  backfill: vi.fn<(client: unknown, input: { boxes: Array<Box>; seed: string }) => Promise<void>>(
    async () => {},
  ),
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// The live stream is the Durable Object a page listens on; the cron has no page to tell.
vi.mock('../../fate/live.ts', () => ({
  fateStream: { withEnv: () => ({ publish: async () => {} }) },
}));

vi.mock('void/env', () => ({ env: new Proxy({}, { get: () => undefined }) }));

vi.mock('void/storage', () => ({ storage: {} }));

vi.mock('../../campaign/release.ts', () => ({ backfillReleases: backfill }));

vi.mock('../../xrpl/serverClient.ts', () => ({ serverClient: () => ({}) }));

const VERIFIER = { XRPL_NETWORK: 'xrpl:testnet', XRPL_VERIFIER_SEED: 'sVerifier' };

const [fixture] = v.parse(
  quakeHistory,
  JSON.parse(readFileSync(new URL('./fixtures/p2p-551.json', import.meta.url), 'utf8')),
);

// A detailed 6弱 report in 熊本県: the event that releases every SONAE box there.
const quakeReply = () =>
  new Response(
    JSON.stringify([
      {
        ...fixture,
        earthquake: { ...fixture?.earthquake, maxScale: 55 },
        issue: { type: 'DetailScale' },
        points: [{ addr: '球磨村渡', pref: '熊本県', scale: 55 }],
      },
    ]),
    { headers: { 'content-type': 'application/json' }, status: 200 },
  );

const createdAt = new Date('2026-11-20T00:00:00+09:00');

const addBox = (id: string, closedAt: Date | null) =>
  db.insert(campaign).values({
    account: `account-${id}`,
    closedAt,
    condition: 'C',
    createdAt,
    fulfillment: 'F',
    id,
    kind: 'SONAE',
    ownerId: 'owner',
    prefecture: '熊本県',
    title: id,
  });

beforeEach(async () => {
  clearTables('campaign', 'user');
  backfill.mockReset().mockResolvedValue();
  await seedUser('owner');
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => quakeReply()),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const releasedAt = async (id: string) =>
  (await db.query.campaign.findFirst({ columns: { releasedAt: true }, where: eq(campaign.id, id) }))
    ?.releasedAt ?? null;

test('a quake releases the open SONAE box and leaves a closed one alone', async () => {
  await addBox('open', null);
  await addBox('closed', new Date('2026-11-21T00:00:00+09:00'));

  await releaseQuakeBoxes(partialFake({}), partialFake({}), partialFake({}));

  expect(await releasedAt('open')).not.toBeNull();
  expect(await releasedAt('closed')).toBeNull();
});

test('a failing release credential leaves the box released', async () => {
  await addBox('open', null);
  backfill.mockRejectedValue(new Error('actNotFound'));
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

  try {
    await releaseQuakeBoxes(partialFake({}), partialFake(VERIFIER), partialFake({}));

    expect(await releasedAt('open')).not.toBeNull();
    expect(logged).toHaveBeenCalledWith('release credentials not back-filled', expect.any(Error));
  } finally {
    logged.mockRestore();
  }
});

test('a released box still without the credential is handed to the back-fill on the next run', async () => {
  await addBox('open', null);
  await releaseQuakeBoxes(partialFake({}), partialFake({}), partialFake({}));
  expect(backfill).not.toHaveBeenCalled();

  await releaseQuakeBoxes(partialFake({}), partialFake(VERIFIER), partialFake({}));

  expect(backfill).toHaveBeenCalledWith(expect.anything(), {
    boxes: [{ account: 'account-open', id: 'open', note: expect.stringContaining('震度') }],
    seed: 'sVerifier',
  });
});
