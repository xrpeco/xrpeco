import { eq } from 'drizzle-orm';
import { beforeEach, expect, test } from 'vite-plus/test';
import { campaign } from '../../../db/schema.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { isSonae } from '../kind.ts';

const refused = { cause: { message: 'campaign kind/SONAE fields constraint failed' } };

const base = (id: string) => ({
  account: `rAcct-${id}`,
  id,
  ownerId: 'owner',
  title: id,
});

beforeEach(async () => {
  clearTables('campaign', 'user');
  await seedUser('owner');
});

test('SONAE requires both condition and fulfillment; releasedAt and triggerNote are allowed', async () => {
  await db.insert(campaign).values({
    ...base('sonae-ok'),
    condition: 'C',
    fulfillment: 'F',
    kind: 'SONAE',
  });

  await db
    .update(campaign)
    .set({ releasedAt: new Date(1000), triggerNote: '震度5強' })
    .where(eq(campaign.id, 'sonae-ok'));

  await expect(
    db.insert(campaign).values({ ...base('sonae-no-cond'), kind: 'SONAE' }),
  ).rejects.toMatchObject(refused);
  await expect(
    db.insert(campaign).values({ ...base('sonae-only-cond'), condition: 'C', kind: 'SONAE' }),
  ).rejects.toMatchObject(refused);
  await expect(
    db.insert(campaign).values({ ...base('sonae-only-fulf'), fulfillment: 'F', kind: 'SONAE' }),
  ).rejects.toMatchObject(refused);
  await expect(
    db.update(campaign).set({ fulfillment: null }).where(eq(campaign.id, 'sonae-ok')),
  ).rejects.toMatchObject(refused);
});

test('RELIEF forbids condition, fulfillment, releasedAt, and triggerNote', async () => {
  await db.insert(campaign).values({ ...base('relief-ok'), kind: 'RELIEF' });

  await expect(
    db.insert(campaign).values({ ...base('relief-cond'), condition: 'C', kind: 'RELIEF' }),
  ).rejects.toMatchObject(refused);
  await expect(
    db.insert(campaign).values({
      ...base('relief-both'),
      condition: 'C',
      fulfillment: 'F',
      kind: 'RELIEF',
    }),
  ).rejects.toMatchObject(refused);
  await expect(
    db.insert(campaign).values({
      ...base('relief-released'),
      kind: 'RELIEF',
      releasedAt: new Date(1000),
    }),
  ).rejects.toMatchObject(refused);
  await expect(
    db.insert(campaign).values({ ...base('relief-note'), kind: 'RELIEF', triggerNote: 'デモ' }),
  ).rejects.toMatchObject(refused);
  await expect(
    db
      .update(campaign)
      .set({ releasedAt: new Date(1000) })
      .where(eq(campaign.id, 'relief-ok')),
  ).rejects.toMatchObject(refused);
  await expect(
    db.update(campaign).set({ triggerNote: 'デモ' }).where(eq(campaign.id, 'relief-ok')),
  ).rejects.toMatchObject(refused);
});

test('isSonae recognizes an unreleased pledge box and refuses relief or incomplete rows', () => {
  // The campaign view withholds `fulfillment` until release (src/fate/views.ts), so a donor sees it as null.
  expect(isSonae({ condition: 'A0258020', fulfillment: null, kind: 'SONAE' })).toBe(true);
  expect(isSonae({ condition: null, fulfillment: null, kind: 'RELIEF' })).toBe(false);
  expect(isSonae({ condition: null, fulfillment: null, kind: 'SONAE' })).toBe(false);
});
