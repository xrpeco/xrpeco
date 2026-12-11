import { defineHandler, defineHead, type InferProps } from 'void';
import { db, desc, eq } from 'void/db';
import { env } from 'void/env';
import { campaign, campaignLedger } from '../db/schema.ts';
import { siteHostsOf } from '../src/xrpl/did.ts';
import { parseXrplAddress } from '../src/xrpl/schemas.ts';
import { verifierAddress } from '../src/xrpl/verifier.ts';

export type Props = InferProps<typeof loader>;

// `?address=` shows anyone's book: it is all public ledger data, so a book can be shared and checked.
export const loader = defineHandler(async (c) => {
  const query = c.req.query('address');
  const parsed = query === undefined ? null : parseXrplAddress(query);

  // `createdAt` and `gifts` decide which boxes may hold a 満願 record worth reading from the ledger.
  const campaigns = await db
    .select({
      account: campaign.account,
      createdAt: campaign.createdAt,
      gifts: campaignLedger.gifts,
      id: campaign.id,
      kind: campaign.kind,
      prefecture: campaign.prefecture,
      title: campaign.title,
    })
    .from(campaign)
    .leftJoin(campaignLedger, eq(campaignLedger.id, campaign.id))
    // ponytail: newest 500 boxes; page the stamp book past this (a book of older boxes would miss stamps).
    .orderBy(desc(campaign.createdAt), desc(campaign.id))
    .limit(500);

  const siteHosts = siteHostsOf(env.AUTH_ORIGINS);

  return {
    address: parsed?.address ?? null,
    badAddress: query !== undefined && parsed === null,
    campaigns,
    gateway: env.PINATA_GATEWAY,
    // Unset AUTH_ORIGINS (local dev): stamps made on this host, as the pin endpoint names it.
    siteHosts: siteHosts.length > 0 ? siteHosts : [new URL(c.req.url).host],
    verifier: verifierAddress(env),
  };
});

export const head = defineHead(() => ({ title: 'Stamp book' }));
