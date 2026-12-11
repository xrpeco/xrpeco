import { and, eq, isNotNull, isNull, sql } from 'drizzle-orm';
import { db } from 'void/db';
import { campaign, user } from '../../db/schema.ts';

/**
 * Owner of the closed boxes whose organizer left. Nobody can sign in as it: it has no password, no passkey and is
 * banned. The `user_keeps_boxes` trigger (db/migrations) refuses to delete any user who still owns a box, so a
 * closed box, its public page and its ledger index outlive the account that opened it.
 */
export const CLOSED_BOX_KEEPER = {
  banned: true,
  email: 'closed-boxes@xrp.eco.invalid',
  emailVerified: false,
  id: 'closed-box-keeper',
  name: 'Closed donation boxes',
  role: 'user',
} as const;

export const ownsOpenDonationBox = async (userId: string) =>
  (
    await db
      .select({ id: campaign.id })
      .from(campaign)
      .where(and(eq(campaign.ownerId, userId), isNull(campaign.closedAt)))
      .limit(1)
  ).length > 0;

/**
 * Runs just before the account row is deleted. A box opened in between is still caught: the trigger aborts the
 * delete itself.
 */
export const handOverClosedBoxes = async (userId: string) => {
  const now = new Date();

  await db.batch([
    db
      .insert(user)
      .values({ ...CLOSED_BOX_KEEPER, createdAt: now, updatedAt: now })
      .onConflictDoNothing({ target: user.id }),
    db
      .update(campaign)
      .set({ ownerId: CLOSED_BOX_KEEPER.id })
      .where(and(eq(campaign.ownerId, userId), isNotNull(campaign.closedAt))),
  ]);
};

/**
 * Deletes one of the user's passkeys unless it is their last. One statement, so two removals at once cannot both
 * see two passkeys and leave none.
 */
export const removePasskeyKeepingOne = async (
  userId: string,
  id: string,
): Promise<'last' | 'missing' | 'removed'> => {
  const removed = await db.all<{ id: string }>(sql`
    DELETE FROM passkey
    WHERE id = ${id} AND userId = ${userId}
      AND (SELECT count(*) FROM passkey WHERE userId = ${userId}) > 1
    RETURNING id`);

  if (removed.length > 0) {
    return 'removed';
  }

  const kept = await db.all<{ id: string }>(
    sql`SELECT id FROM passkey WHERE id = ${id} AND userId = ${userId}`,
  );

  return kept.length > 0 ? 'last' : 'missing';
};
