import * as v from 'valibot';
import { defineHandler } from 'void';
import { db, inArray } from 'void/db';
import { campaign, campaignLedger } from '../../db/schema.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';

// The app just sent a transaction or a Batch (8 inner payments at most: 9 accounts) from or to these accounts
// (src/xrpl/send.ts). A box among them counts as changed, so the next indexer tick reads
// it (readDue) and an on-the-spot gift reaches the totals within 2 minutes, not 10.
// Unverified on purpose: a false touch only costs one account_info a tick for an hour, within the tick's budget.
export const postBody = v.object({
  accounts: v.pipe(v.array(classicAddress), v.minLength(1), v.maxLength(9)),
});

export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  await db
    .update(campaignLedger)
    .set({ changedAt: Date.now() })
    .where(
      inArray(
        campaignLedger.id,
        db
          .select({ id: campaign.id })
          .from(campaign)
          .where(inArray(campaign.account, body.accounts)),
      ),
    );

  return c.body(null, 204);
});
