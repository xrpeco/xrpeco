import * as v from 'valibot';
import { and, db, eq } from 'void/db';
import { campaign } from '../../db/schema.ts';
import type { Prefecture } from '../lib/prefectures.ts';
import { readCappedJson } from '../lib/readCapped.ts';
import {
  areaNames,
  JMA_AREA_URL,
  jmaOffice,
  jmaWarningUrl,
  P2P_URL,
  p2pHistory,
  warningDocuments,
  warningReport,
  type DisasterReport,
  type Section,
} from './disaster.ts';
import { p2pReportSchema, sectionSchema, warningReportSchema } from './reportSchema.ts';

export const QUAKE_SECONDS = 180;
export const WARNING_SECONDS = 600;
const DAY_SECONDS = 86_400;
const TIMEOUT_MS = 8000;

// A large quake lists every station, so P2P can grow by megabytes.
const UPSTREAM_MAX_BYTES = 8 * 1024 * 1024;

// An empty or unreadable list would read as "all clear", so a failed parse is a failure, not [].
const fetchParsed = async <T extends v.GenericSchema>(
  url: string,
  seconds: number,
  schema: T,
): Promise<v.InferOutput<T> | null> => {
  const response = await fetch(url, {
    cf: { cacheEverything: true, cacheTtl: seconds },
    headers: { 'user-agent': 'xrp.eco (+https://xrp.eco)' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);

  if (!response?.ok) {
    return null;
  }

  const parsed = v.safeParse(
    schema,
    await readCappedJson(response, UPSTREAM_MAX_BYTES).catch(() => null),
  );

  return parsed.success ? parsed.output : null;
};

const list = v.array(v.unknown());

const areaNamesRecord = v.record(v.string(), v.string());

// Each source keeps its parsed result under its own URL and TTL: one P2P copy serves every
// prefecture, and a slow or broken source costs only its own section. Failures are not cached.
const cached = async <T>(
  url: string,
  seconds: number,
  schema: v.GenericSchema<T>,
  load: () => Promise<T | null>,
): Promise<Section<T>> => {
  const cache = await caches.open('disaster');
  const key = new Request(url);
  const hit = await cache.match(key);

  if (hit) {
    const parsed = v.safeParse(sectionSchema(schema), await hit.json().catch(() => null));

    if (parsed.success) {
      return parsed.output;
    }
  }

  const data = await load().catch(() => null);

  if (data === null) {
    return null;
  }

  const section = { data, fetchedAt: Date.now() };

  await cache.put(
    key,
    Response.json(section, { headers: { 'cache-control': `public, max-age=${seconds}` } }),
  );

  return section;
};

const loadNames = () =>
  cached(JMA_AREA_URL, DAY_SECONDS, areaNamesRecord, async () => {
    const names = await fetchParsed(JMA_AREA_URL, DAY_SECONDS, areaNames);

    return names && names.size > 0 ? Object.fromEntries(names) : null;
  });

export const loadQuakes = () =>
  cached(P2P_URL, QUAKE_SECONDS, p2pReportSchema, async () => {
    const json = await fetchParsed(P2P_URL, QUAKE_SECONDS, list);

    return json && v.parse(p2pHistory, json);
  });

/** `/api/disaster`'s report for one prefecture; the agent tools call this instead of fetching the route. */
export const disasterReport = async (prefecture: Prefecture): Promise<DisasterReport> => {
  const office = jmaOffice(prefecture);
  const warningUrl = jmaWarningUrl(office);

  const [p2p, jma, campaigns] = await Promise.all([
    loadQuakes(),
    cached(warningUrl, WARNING_SECONDS, warningReportSchema, async () => {
      const [json, names] = await Promise.all([
        fetchParsed(warningUrl, WARNING_SECONDS, list),
        loadNames(),
      ]);

      return (
        json &&
        warningReport(v.parse(warningDocuments, json), new Map(Object.entries(names?.data ?? {})))
      );
    }),
    db.query.campaign
      .findMany({
        columns: { id: true, title: true },
        where: and(eq(campaign.kind, 'SONAE'), eq(campaign.prefecture, prefecture)),
      })
      .catch(() => []),
  ]);

  return { campaigns, jma, office, p2p, prefecture };
};
