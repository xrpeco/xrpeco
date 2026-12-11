import { eq, sql } from 'drizzle-orm';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { campaign, campaignLedger, user } from '../../../db/schema.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import {
  CLOSED_BOX_KEEPER,
  handOverClosedBoxes,
  ownsOpenDonationBox,
  removePasskeyKeepingOne,
} from '../accountDeletion.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const now = new Date('2026-11-28T00:00:00Z');

const addUser = (id: string) =>
  db
    .insert(user)
    .values({ createdAt: now, email: `${id}@example.com`, id, name: id, updatedAt: now });

const addPasskey = async (id: string, userId: string) => {
  await addUser(userId).onConflictDoNothing();

  await db.run(sql`
    INSERT INTO passkey (id, publicKey, userId, credentialID, counter, deviceType, backedUp)
    VALUES (${id}, 'key', ${userId}, ${`cred-${id}`}, 0, 'singleDevice', 0)`);
};

const passkeysOf = async (userId: string) =>
  (await db.all<{ id: string }>(sql`SELECT id FROM passkey WHERE userId = ${userId}`)).length;

// drizzle wraps the SQLite error; the trigger's reason is its cause.
const refused = {
  cause: expect.objectContaining({ message: expect.stringMatching(/owns a donation box/) }),
};

// The `user_keeps_boxes` trigger refuses a user delete while boxes reference the user; campaign goes first.
beforeEach(() => clearTables('campaign_ledger', 'campaign', 'passkey', 'user'));

test('two removals at once leave one passkey; the last one is refused', async () => {
  await addPasskey('p1', 'alice');
  await addPasskey('p2', 'alice');

  const results = await Promise.all([
    removePasskeyKeepingOne('alice', 'p1'),
    removePasskeyKeepingOne('alice', 'p2'),
  ]);

  expect(results.toSorted()).toEqual(['last', 'removed']);
  expect(await passkeysOf('alice')).toBe(1);
});

test("someone else's passkey is not found and stays", async () => {
  await addPasskey('p1', 'alice');
  await addPasskey('p2', 'alice');

  expect(await removePasskeyKeepingOne('mallory', 'p1')).toBe('missing');
  expect(await passkeysOf('alice')).toBe(2);
});

test('a user who owns a box cannot be deleted by any path, open or closed', async () => {
  await addUser('organizer');
  await db
    .insert(campaign)
    .values({ account: 'rBox', id: 'c1', kind: 'RELIEF', ownerId: 'organizer', title: 'Meals' });

  // As the admin plugin's removeUser or a direct query would.
  await expect(db.delete(user).where(eq(user.id, 'organizer'))).rejects.toMatchObject(refused);
  expect(await db.select({ id: user.id }).from(user).where(eq(user.id, 'organizer'))).toHaveLength(
    1,
  );
  expect(await ownsOpenDonationBox('organizer')).toBe(true);
});

test('after closing every box the organizer leaves, and the box and its ledger index stay public', async () => {
  await addUser('organizer');
  await db.insert(campaign).values({
    account: 'rBox',
    closedAt: now,
    id: 'c1',
    kind: 'RELIEF',
    ownerId: 'organizer',
    title: 'Meals',
  });
  await db
    .insert(campaignLedger)
    .values({ checkedAt: 1, gifts: 12, id: 'c1', receivedDrops: 5_000_000 });

  expect(await ownsOpenDonationBox('organizer')).toBe(false);

  await handOverClosedBoxes('organizer');
  await db.delete(user).where(eq(user.id, 'organizer'));

  expect(await db.select({ id: user.id }).from(user).where(eq(user.id, 'organizer'))).toEqual([]);
  expect(await db.select({ ownerId: campaign.ownerId }).from(campaign)).toEqual([
    { ownerId: CLOSED_BOX_KEEPER.id },
  ]);
  expect(await db.select({ gifts: campaignLedger.gifts }).from(campaignLedger)).toEqual([
    { gifts: 12 },
  ]);
});

test('an open box is left with its owner when the closed ones are handed over', async () => {
  await addUser('organizer');
  await db.insert(campaign).values([
    { account: 'rOpen', id: 'open', kind: 'RELIEF', ownerId: 'organizer', title: 'Open' },
    {
      account: 'rShut',
      closedAt: now,
      id: 'shut',
      kind: 'RELIEF',
      ownerId: 'organizer',
      title: 'Shut',
    },
  ]);

  await handOverClosedBoxes('organizer');

  expect(
    (await db.select({ id: campaign.id, ownerId: campaign.ownerId }).from(campaign)).toSorted(
      (a, b) => a.id.localeCompare(b.id),
    ),
  ).toEqual([
    { id: 'open', ownerId: 'organizer' },
    { id: 'shut', ownerId: CLOSED_BOX_KEEPER.id },
  ]);
  await expect(db.delete(user).where(eq(user.id, 'organizer'))).rejects.toMatchObject(refused);
  expect(await db.select({ id: user.id }).from(user).where(eq(user.id, 'organizer'))).toHaveLength(
    1,
  );
});
