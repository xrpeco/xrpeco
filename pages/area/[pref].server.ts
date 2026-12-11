import { defineHandler, defineHead, type InferProps } from 'void';
import { and, db, desc, eq, gt, inArray, like, or } from 'void/db';
import { campaign, campaignLedger, news, post } from '../../db/schema.ts';
import { asPrefecture } from '../../src/lib/prefectures.ts';

export type Props = InferProps<typeof loader>;

const BOXES_MAX = 24;
const NEWS_MAX = 5;
const POSTS_MAX = 5;

// Each read is one index range: campaign_prefecture_kind_idx, post_prefecture_at_idx, news_publishedAt_idx.
export const loader = defineHandler(async (c) => {
  const prefecture = asPrefecture(c.req.param('pref'));

  if (!prefecture) {
    return c.notFound();
  }

  const [boxes, alerts, posts] = await db.batch([
    db
      .select({
        account: campaign.account,
        createdAt: campaign.createdAt,
        id: campaign.id,
        kind: campaign.kind,
        place: campaign.place,
        prefecture: campaign.prefecture,
        receivedDrops: campaignLedger.receivedDrops,
        title: campaign.title,
      })
      .from(campaign)
      .leftJoin(campaignLedger, eq(campaignLedger.id, campaign.id))
      .where(eq(campaign.prefecture, prefecture))
      .orderBy(desc(campaign.createdAt))
      .limit(BOXES_MAX),
    db
      .select({
        id: news.id,
        kind: news.kind,
        publishedAt: news.publishedAt,
        severity: news.severity,
        title: news.title,
        url: news.url,
      })
      .from(news)
      .where(
        and(
          gt(news.severity, 0),
          or(eq(news.prefectures, ''), like(news.prefectures, `%|${prefecture}|%`)),
        ),
      )
      .orderBy(desc(news.publishedAt), desc(news.id))
      .limit(NEWS_MAX),
    // Safety reports (SAFE) are a person's own news; the area page shows what is needed, offered or known.
    db
      .select({ at: post.at, body: post.body, id: post.id, kind: post.kind })
      .from(post)
      .where(and(eq(post.prefecture, prefecture), inArray(post.kind, ['NEED', 'OFFER', 'INFO'])))
      .orderBy(desc(post.at))
      .limit(POSTS_MAX),
  ]);

  return {
    alerts,
    boxes: boxes.map((box) => ({
      ...box,
      createdAt: box.createdAt.getTime(),
      receivedDrops: box.receivedDrops ?? null,
    })),
    posts,
    prefecture,
  };
});

export const head = defineHead<Props>((_c, { prefecture }) => ({ title: prefecture }));
