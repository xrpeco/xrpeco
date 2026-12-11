import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, db, desc, eq, gt, like, or } from 'void/db';
import { news } from '../../db/schema.ts';
import { PREFECTURES } from '../../src/lib/prefectures.ts';
import { type NewsEntry, splitPrefectures } from '../../src/news/feeds.ts';

const LIMIT = 200;

// `pref` narrows to one prefecture plus whole-country items; `since` (ms) returns only newer items.
export const getQuery = v.object({
  pref: v.optional(v.union([v.literal(''), v.picklist(PREFECTURES)]), ''),
  since: v.optional(v.pipe(v.string(), v.toNumber(), v.integer(), v.minValue(0)), '0'),
});

export const GET = defineHandler.withValidator({ query: getQuery })(async (
  _c,
  { query: { pref, since } },
) => {
  const rows = await db
    .select({
      id: news.id,
      kind: news.kind,
      prefectures: news.prefectures,
      publishedAt: news.publishedAt,
      severity: news.severity,
      summary: news.summary,
      title: news.title,
      url: news.url,
    })
    .from(news)
    .where(
      and(
        gt(news.publishedAt, since),
        gt(news.severity, 0),
        pref ? or(eq(news.prefectures, ''), like(news.prefectures, `%|${pref}|%`)) : undefined,
      ),
    )
    .orderBy(desc(news.publishedAt), desc(news.id))
    .limit(LIMIT);

  const items: Array<NewsEntry> = rows.map(({ prefectures, ...row }) => ({
    ...row,
    prefectures: splitPrefectures(prefectures),
  }));

  // The cron runs every 5 minutes and open tabs get a live nudge on change, so 2 minutes of edge cache + SWR avoids redundant D1 reads.
  return Response.json(
    { items },
    { headers: { 'cache-control': 'public, max-age=120, stale-while-revalidate=300' } },
  );
});
