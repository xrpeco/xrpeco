import * as v from 'valibot';
import { defineScheduled } from 'void';
import { db, inArray, lt, sql, type BatchItem } from 'void/db';
import { news, newsFeed } from '../db/schema.ts';
import { asBatch, D1_MAX_PARAMS, inChunks } from '../src/lib/d1.ts';
import { PREFECTURES } from '../src/lib/prefectures.ts';
import { readCapped } from '../src/lib/readCapped.ts';
import {
  FDMA_DISASTER_URL,
  JMA_EQVOL_URL,
  JMA_EXTRA_URL,
  JMA_QUAKE_URL,
  JMA_TSUNAMI_URL,
  joinPrefectures,
  newsTopic,
  parseFdmaRss,
  parseJmaAtom,
  parseJmaQuakes,
  parseJmaTsunami,
  quakeList,
  SEVERITY,
  tsunamiList,
  type NewsItem,
} from '../src/news/feeds.ts';
import { newsStream } from '../src/news/live.ts';
import { startPushes, vapidEnv, vapidKeys } from '../src/news/push.ts';

// Run every 5 minutes by crons/periodic.ts, so the agencies' feeds are not overloaded; ETag/Last-Modified and edge
// cache further cut traffic.

const DAY_MS = 86_400_000;
const KEEP_MS = 30 * DAY_MS;
const TIMEOUT_MS = 8000;
const EDGE_CACHE_SECONDS = 240;

// Older than this when first seen (a backlog, a restart) is listed but not pushed.
const PUSH_WINDOW_MS = 30 * 60_000;

// The JMA feeds are tens of KB; a megabyte only means the upstream misbehaves.
const FEED_MAX_BYTES = 1024 * 1024;

const FEEDS: ReadonlyArray<{
  parse: (text: string) => Array<NewsItem>;
  url: string;
}> = [
  { parse: parseJmaAtom, url: JMA_EXTRA_URL },
  { parse: parseJmaAtom, url: JMA_EQVOL_URL },
  {
    parse: (text) => parseJmaQuakes(v.parse(quakeList, JSON.parse(text))),
    url: JMA_QUAKE_URL,
  },
  {
    parse: (text) => parseJmaTsunami(v.parse(tsunamiList, JSON.parse(text))),
    url: JMA_TSUNAMI_URL,
  },
  { parse: parseFdmaRss, url: FDMA_DISASTER_URL },
];

type Validators = Pick<typeof newsFeed.$inferSelect, 'checkedAt' | 'etag' | 'lastModified'>;

// A feed that is down, slow, unchanged (304 or the same ETag) or unreadable yields null; the next
// run retries. The validators come back with the items and are stored only together with them.
const poll = async ({ parse, url }: (typeof FEEDS)[number], seen: Validators | undefined) => {
  const headers = new Headers({ 'user-agent': 'xrp.eco (+https://xrp.eco)' });

  if (seen?.etag) {
    headers.set('if-none-match', seen.etag);
  }

  if (seen?.lastModified) {
    headers.set('if-modified-since', seen.lastModified);
  }

  const response = await fetch(url, {
    cf: { cacheEverything: true, cacheTtl: EDGE_CACHE_SECONDS },
    headers,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);

  if (response?.status !== 200) {
    return null;
  }

  const next = {
    etag: response.headers.get('etag'),
    lastModified: response.headers.get('last-modified'),
  };

  if (
    seen &&
    next.etag !== null &&
    next.etag === seen.etag &&
    next.lastModified === seen.lastModified
  ) {
    return null;
  }

  const text = await readCapped(response, FEED_MAX_BYTES).catch(() => null);

  if (text === null) {
    return null;
  }

  try {
    return { feed: { ...next, checkedAt: Date.now(), url }, items: parse(text) };
  } catch {
    return null;
  }
};

const rowOf = (item: NewsItem) => ({ ...item, prefectures: joinPrefectures(item.prefectures) });

// Bound parameters per row (the keys of `rowOf`); the upsert below binds none of its own.
const NEWS_COLUMNS = 8;
const excluded = (column: string) => sql.raw(`excluded.\`${column}\``);

// A per-office warning that drops below critical may be pushed again when it next rises.
const newsUpsert = {
  kind: excluded('kind'),
  // `sql.raw` only ever gets this file's own column names, never input.
  // react-doctor-disable-next-line react-doctor/raw-sql-injection-risk
  notifiedAt: sql`CASE WHEN excluded.\`severity\` < ${sql.raw(String(SEVERITY.critical))} THEN NULL ELSE ${news.notifiedAt} END`,
  prefectures: excluded('prefectures'),
  publishedAt: excluded('publishedAt'),
  severity: excluded('severity'),
  summary: excluded('summary'),
  title: excluded('title'),
  url: excluded('url'),
};

// One D1 round-trip, applied as a single transaction.
const runBatch = async (queries: ReadonlyArray<BatchItem<'sqlite'>>) => {
  const batch = asBatch(queries);

  if (batch) {
    await db.batch(batch);
  }
};

export const ingestNews = defineScheduled(async (_controller, runtimeEnv) => {
  const now = Date.now();

  const validators = new Map((await db.select().from(newsFeed)).map((row) => [row.url, row]));

  const polled = (
    await Promise.all(FEEDS.map((feed) => poll(feed, validators.get(feed.url))))
  ).filter((result) => result !== null);

  if (polled.length === 0) {
    return;
  }

  // Last one wins when two feeds carry the same id.
  const fetched = [
    ...new Map(
      polled
        .flatMap(({ items }) => items)
        .filter((item) => Number.isFinite(item.publishedAt) && item.publishedAt > now - KEEP_MS)
        .map((item) => [item.id, item]),
    ).values(),
  ];

  const storedChunks = asBatch(
    inChunks(
      fetched.map(({ id }) => id),
      D1_MAX_PARAMS,
    ).map((ids) =>
      db
        .select({
          id: news.id,
          notifiedAt: news.notifiedAt,
          prefectures: news.prefectures,
          publishedAt: news.publishedAt,
          severity: news.severity,
          summary: news.summary,
          title: news.title,
        })
        .from(news)
        .where(inArray(news.id, ids)),
    ),
  );

  const stored = new Map(
    (storedChunks ? (await db.batch(storedChunks)).flat() : []).map((row) => [row.id, row]),
  );

  // Only new or changed rows are written: the quake list repeats ~300 events on every change.
  const changed = fetched.filter((item) => {
    const row = stored.get(item.id);
    const next = rowOf(item);

    return (
      !row ||
      (row.publishedAt <= next.publishedAt &&
        (row.title !== next.title ||
          row.summary !== next.summary ||
          row.severity !== next.severity ||
          row.prefectures !== next.prefectures))
    );
  });

  // The feed validators are written in the same transaction as the items: if the items fail to store, the
  // next run still sees the feed as changed and ingests them again.
  await runBatch([
    db.delete(news).where(lt(news.publishedAt, now - KEEP_MS)),
    ...inChunks(changed, Math.floor(D1_MAX_PARAMS / NEWS_COLUMNS)).map((part) =>
      db
        .insert(news)
        .values(part.map(rowOf))
        .onConflictDoUpdate({ set: newsUpsert, target: news.id }),
    ),
    ...polled.map(({ feed }) =>
      db.insert(newsFeed).values(feed).onConflictDoUpdate({ set: feed, target: newsFeed.url }),
    ),
  ]);

  if (changed.length === 0) {
    return;
  }

  // Open /news tabs refetch on this nudge; a missed nudge only delays them to their next load.
  const topics = new Set<string>(['']);

  for (const item of changed) {
    for (const prefecture of item.prefectures.length > 0 ? item.prefectures : PREFECTURES) {
      topics.add(prefecture);
    }
  }

  const live = newsStream.withEnv(runtimeEnv);

  await Promise.allSettled(
    [...topics].map((topic) => live.publish(newsTopic(topic), {}, { type: 'changed' })),
  );

  const toPush = changed.filter(
    (item) =>
      item.severity >= SEVERITY.critical &&
      item.publishedAt > now - PUSH_WINDOW_MS &&
      stored.get(item.id)?.notifiedAt == null,
  );

  const vapid = vapidKeys(v.parse(vapidEnv, runtimeEnv));

  if (toPush.length === 0 || !vapid) {
    return;
  }

  // Queued first, marked after: a failed enqueue leaves the alerts unmarked so the next run tries again, and a
  // failed mark only repeats a push, which the browser folds into the same notification by its tag.
  await startPushes(toPush);

  await runBatch(
    inChunks(
      toPush.map(({ id }) => id),
      // `.set({ notifiedAt: now })` consumes 1 of D1's 100 bind slots.
      D1_MAX_PARAMS - 1,
    ).map((ids) => db.update(news).set({ notifiedAt: now }).where(inArray(news.id, ids))),
  );
});
