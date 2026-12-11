import { defineHandler, defineHead, type InferProps } from 'void';
import { db, eq } from 'void/db';
import { env } from 'void/env';
import { campaign, campaignPayee } from '../../db/schema.ts';
import { photoUrl } from '../../src/social/photo.ts';
import { siteHostsOf } from '../../src/xrpl/did.ts';

export type Props = InferProps<typeof loader>;

// The page reads the campaign and its spending reports through fate; the loader answers 404 early,
// names the tab, and brings payee labels (composite PK) so they paint with the first HTML.
export const loader = defineHandler(async (c) => {
  const id = c.req.param('id') ?? '';

  const [[row], payees] = await db.batch([
    db
      .select({
        description: campaign.description,
        photo: campaign.photo,
        title: campaign.title,
      })
      .from(campaign)
      .where(eq(campaign.id, id))
      .limit(1),
    db
      .select({ address: campaignPayee.address, label: campaignPayee.label })
      .from(campaignPayee)
      .where(eq(campaignPayee.campaignId, id)),
  ]);

  if (!row) {
    return c.notFound();
  }

  return {
    ...row,
    payees,
    siteHosts: siteHostsOf(env.AUTH_ORIGINS),
  };
});

export const head = defineHead<Props>((c, { description, photo, title }) => ({
  meta: [
    ...(description ? [{ content: description.slice(0, 160), name: 'description' }] : []),
    ...(photo
      ? [{ content: new URL(photoUrl(photo), c.req.url).toString(), property: 'og:image' }]
      : []),
  ],
  title,
}));
