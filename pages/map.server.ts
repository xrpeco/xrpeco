import { defineHandler, defineHead, type InferProps } from 'void';
import { db, desc, isNotNull } from 'void/db';
import { campaign } from '../db/schema.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async () => ({
  campaigns: await db.query.campaign.findMany({
    columns: { id: true, kind: true, prefecture: true, title: true },
    // ponytail: newest 500 located boxes; cluster or tile the map past this.
    orderBy: [desc(campaign.createdAt), desc(campaign.id)],
    limit: 500,
    where: isNotNull(campaign.prefecture),
  }),
}));

export const head = defineHead(() => ({ title: 'Disaster map' }));
