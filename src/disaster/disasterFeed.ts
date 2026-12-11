import * as v from 'valibot';
import type { DisasterReport, Quake } from './disaster.ts';
import { disasterReportSchema, p2pSectionSchema } from './reportSchema.ts';

// Matches the edge cache of /api/disaster (3 minutes): pages share one request instead of refetching.
const FRESH_MS = 180_000;
const QUAKES_URL = '/api/disaster?only=quakes';

const quakesOnly: v.GenericSchema<Pick<DisasterReport, 'p2p'>> = v.object({
  p2p: p2pSectionSchema,
});

type Cache<T> = Map<string, { at: number; promise: Promise<T> }>;

const reports: Cache<DisasterReport> = new Map();
const quakeLists: Cache<Pick<DisasterReport, 'p2p'>> = new Map();

const load = <T>(
  cache: Cache<T>,
  url: string,
  schema: v.GenericSchema<T>,
  fresh: boolean,
): Promise<T> => {
  const hit = cache.get(url);

  if (hit && !fresh && Date.now() - hit.at < FRESH_MS) {
    return hit.promise;
  }

  const promise = fetch(url).then(async (response) => {
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return v.parse(schema, await response.json());
  });

  cache.set(url, { at: Date.now(), promise });
  promise.catch(() => {
    if (cache.get(url)?.promise === promise) {
      cache.delete(url);
    }
  });

  return promise;
};

export const loadReport = (prefecture: string, fresh = false) =>
  load(
    reports,
    `/api/disaster?prefecture=${encodeURIComponent(prefecture)}`,
    disasterReportSchema,
    fresh,
  );

// P2P quakes are the same in every report, so a recent full report answers without another request.
export const readQuakes = async (): Promise<ReadonlyArray<Quake>> => {
  for (const { at, promise } of reports.values()) {
    if (Date.now() - at < FRESH_MS) {
      const report = await promise.catch(() => null);

      if (report?.p2p) {
        return report.p2p.data.quakes;
      }
    }
  }

  const { p2p } = await load(quakeLists, QUAKES_URL, quakesOnly, false);

  return p2p?.data.quakes ?? [];
};
