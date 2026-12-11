import * as v from 'valibot';
import { defineHandler, defineHead, type InferProps } from 'void';
import { and, db, desc, eq, gt, isNull, or } from 'void/db';
import { env } from 'void/env';
import { campaign } from '../db/schema.ts';
import { CAMPAIGN_ID } from '../src/campaign/id.ts';

const giveQuery = v.object({
  amount: v.optional(v.pipe(v.string(), v.maxLength(20))),
  to: v.optional(v.string()),
});

export type Props = InferProps<typeof loader>;

// Only open relief boxes: a disaster fund takes escrows, which a plain payment would bypass, and a closed box or one
// past its deadline takes no new gifts through the app.
export const loader = defineHandler(async (c) => {
  const campaigns = await db
    .select({
      account: campaign.account,
      id: campaign.id,
      prefecture: campaign.prefecture,
      title: campaign.title,
    })
    .from(campaign)
    .where(
      and(
        eq(campaign.kind, 'RELIEF'),
        isNull(campaign.closedAt),
        or(isNull(campaign.deadline), gt(campaign.deadline, new Date())),
      ),
    )
    // ponytail: newest 500 open boxes; search or page the basket past this.
    .orderBy(desc(campaign.createdAt), desc(campaign.id))
    .limit(500);

  // `amount` pre-fills every chosen box (a reminder link carries it); the page drops what is not an XRP amount.
  const parsed = v.safeParse(giveQuery, {
    amount: c.req.query('amount'),
    to: c.req.query('to'),
  });
  const query = parsed.success ? parsed.output : {};

  return {
    amount: query.amount ?? '',
    campaigns,
    to: (query.to ?? '').split(',').filter((id) => v.is(CAMPAIGN_ID, id)),
    vapidPublicKey: env.VAPID_PUBLIC_KEY ?? null,
  };
});

export const head = defineHead(() => ({ title: 'Donation basket' }));
