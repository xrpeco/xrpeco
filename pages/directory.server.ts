import { defineHandler, defineHead, type InferProps } from 'void';
import { db, desc, eq } from 'void/db';
import { env } from 'void/env';
import { campaign, campaignLedger } from '../db/schema.ts';
import { siteHostsOf } from '../src/xrpl/did.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async () => {
  const rows = await db
    .select({
      account: campaign.account,
      balanceDrops: campaignLedger.balanceDrops,
      createdAt: campaign.createdAt,
      gifts: campaignLedger.gifts,
      goalDrops: campaign.goalDrops,
      id: campaign.id,
      indexedLedger: campaignLedger.indexedLedger,
      kind: campaign.kind,
      prefecture: campaign.prefecture,
      receivedDrops: campaignLedger.receivedDrops,
      title: campaign.title,
    })
    .from(campaign)
    .leftJoin(campaignLedger, eq(campaignLedger.id, campaign.id))
    // ponytail: newest 500 boxes; page the directory (fate campaigns connection, first<=50) past this.
    .orderBy(desc(campaign.createdAt), desc(campaign.id))
    .limit(500);

  return {
    campaigns: rows.map((row) => ({ ...row, createdAt: row.createdAt.getTime() })),
    siteHosts: siteHostsOf(env.AUTH_ORIGINS),
  };
});

export const head = defineHead(() => ({ title: 'Directory' }));
