import * as v from 'valibot';
import { defineHandler } from 'void';
import type { DisasterReport } from '../../src/disaster/disaster.ts';
import {
  disasterReport,
  loadQuakes,
  QUAKE_SECONDS,
  WARNING_SECONDS,
} from '../../src/disaster/report.ts';
import { PREFECTURES } from '../../src/lib/prefectures.ts';

const quakeHeaders = {
  'cache-control': `public, max-age=${QUAKE_SECONDS}, stale-while-revalidate=${WARNING_SECONDS}`,
};

// `?only=quakes` is the map's overlay: P2P only, the same for every prefecture.
export const getQuery = v.union([
  v.object({ only: v.literal('quakes') }),
  v.object({ prefecture: v.picklist(PREFECTURES) }),
]);

export const GET = defineHandler.withValidator({ query: getQuery })(async (_c, { query }) => {
  if (!('prefecture' in query)) {
    return Response.json({ p2p: await loadQuakes() } satisfies Pick<DisasterReport, 'p2p'>, {
      headers: quakeHeaders,
    });
  }

  return Response.json(await disasterReport(query.prefecture), { headers: quakeHeaders });
});
