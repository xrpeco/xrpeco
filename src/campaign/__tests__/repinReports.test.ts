import { eq } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createChallenge } from 'xrp-dev/auth';
import { repinReports } from '../../../crons/_reports.ts';
import { campaign, campaignUpdate } from '../../../db/schema.ts';
import { testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { ECO_APP } from '../../xrpl/app.ts';
import { utf8 } from '../../xrpl/hex.ts';
import {
  signedReportMessage,
  type SignedSpendingReport,
  verifySpendingReport,
} from '../proofName.ts';

const { pin } = vi.hoisted(() => ({
  pin: vi.fn<
    (input: { content: unknown; jwt?: string; name: string }) => Promise<{ cid: string } | null>
  >(),
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('../../lib/ipfs.ts', () => ({ pinJsonToIpfs: pin }));

const box = testWallet(1);
const origin = 'https://xrp.eco';
const report = { body: '炊き出しの食材', photo: null, txHashes: ['C'.repeat(64)] };

const addReport = async (id: string, signed: boolean) => {
  const challenge = await createChallenge('secret', { app: ECO_APP, origin });
  const message = signedReportMessage({ campaignId: 'box', challenge, origin, report });

  await db.insert(campaignUpdate).values({
    ...report,
    campaignId: 'box',
    id,
    proof: signed
      ? {
          app: ECO_APP,
          challenge,
          origin,
          publicKey: box.publicKey,
          signature: box.signMessage(utf8(message)),
        }
      : null,
  });
};

const cidOf = async (id: string) =>
  (await db.query.campaignUpdate.findFirst({ where: eq(campaignUpdate.id, id) }))?.cid ?? null;

beforeEach(async () => {
  clearTables('campaign_update', 'campaign', 'user');
  pin.mockReset();
  await seedUser('owner');
  await db
    .insert(campaign)
    .values({ account: box.address, id: 'box', kind: 'RELIEF', ownerId: 'owner', title: 'box' });
});

test('a report whose pin failed is pinned later with its stored signature, which still verifies', async () => {
  pin.mockResolvedValue({ cid: 'bafyrepinned' });
  await addReport('signed', true);

  await repinReports('jwt');

  expect(await cidOf('signed')).toBe('bafyrepinned');
  // The cron's own key: `void/env` has none inside a scheduled run.
  expect(pin.mock.calls[0]?.[0].jwt).toBe('jwt');
  // SAFETY: the job pins the SignedSpendingReport it rebuilt from the row.
  const pinned = pin.mock.calls[0]?.[0].content as SignedSpendingReport;
  expect(verifySpendingReport(pinned)).toBe(box.address);
});

test('a pin that fails again leaves the report unpinned for the next run', async () => {
  pin.mockResolvedValue(null);
  await addReport('signed', true);

  await repinReports('jwt');

  expect(await cidOf('signed')).toBeNull();
});

test('a report without a stored signature is never pinned', async () => {
  await addReport('legacy', false);

  await repinReports('jwt');

  expect(pin).not.toHaveBeenCalled();
});

test('without a Pinata key the cron pins nothing and keeps the report waiting', async () => {
  await addReport('r1', true);
  pin.mockResolvedValue({ cid: 'bafyrepinned' });

  await repinReports(undefined);

  expect(pin).not.toHaveBeenCalled();
});
