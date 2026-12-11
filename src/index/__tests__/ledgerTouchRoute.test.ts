import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { campaign, campaignLedger } from '../../../db/schema.ts';
import { POST } from '../../../routes/api/ledger-touch.ts';
import { DONOR_LAYERS } from '../../demo/scenario.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { readDue } from '../flows.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// SAFETY: the route reads only its validated body.
const app = new Hono().post('/api/ledger-touch', partialFake<typeof POST, Handler>(POST));

const [donor, box, other] = DONOR_LAYERS.map((layer) => layer.wallet);

const now = Date.parse('2026-11-28T00:00:00Z');

// Both boxes quiet for a day and checked a minute ago: the indexer would skip them for the next 9 minutes.
beforeEach(async () => {
  vi.useFakeTimers({ now, toFake: ['Date'] });
  clearTables('campaign_ledger', 'campaign');
  await seedUser('organizer');
  await db.insert(campaign).values([
    {
      account: box!,
      condition: 'C',
      fulfillment: 'F',
      id: 'c1',
      kind: 'SONAE',
      ownerId: 'organizer',
      title: 'box',
    },
    {
      account: other!,
      condition: 'C',
      fulfillment: 'F',
      id: 'c2',
      kind: 'SONAE',
      ownerId: 'organizer',
      title: 'other',
    },
  ]);
  await db.insert(campaignLedger).values(
    ['c1', 'c2'].map((id) => ({
      changedAt: now - 86_400_000,
      checkedAt: now - 60_000,
      id,
      indexedLedger: 100,
      lastTx: 'A',
    })),
  );
});

afterEach(() => vi.useRealTimers());

test('after a gift sent from the app, the box is read on the next indexer tick; other boxes keep waiting', async () => {
  const res = await app.request('/api/ledger-touch', {
    body: JSON.stringify({ accounts: [donor, box] }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(res.status).toBe(204);

  const rows = await db.select().from(campaignLedger);
  const due = Object.fromEntries(rows.map((row) => [row.id, readDue(row, Date.now())]));

  expect(due).toEqual({ c1: true, c2: false });
});

test('a basket (Batch) touches every box it paid in one request', async () => {
  const res = await app.request('/api/ledger-touch', {
    body: JSON.stringify({ accounts: [donor, box, other] }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(res.status).toBe(204);

  const rows = await db.select().from(campaignLedger);

  expect(rows.every((row) => readDue(row, Date.now()))).toBe(true);
});
