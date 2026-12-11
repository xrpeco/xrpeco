import * as v from 'valibot';
import { defineHandler } from 'void';
import {
  inJapanRange,
  municipalityName,
  prefectureOfMuni,
  roundKm,
  type Place,
} from '../../../src/geo/place.ts';
import { readCapped, readCappedJson } from '../../../src/lib/readCapped.ts';

const GSI_REVERSE = 'https://mreversegeocoder.gsi.go.jp/reverse-geocoder/LonLatToAddress';
const GSI_MUNI = 'https://maps.gsi.go.jp/js/muni.js';
const MONTH_SECONDS = 30 * 86_400;
const TIMEOUT_MS = 8000;

const coordinate = v.pipe(v.string(), v.regex(/^-?\d{1,3}(\.\d+)?$/), v.toNumber());
const gsiAnswer = v.object({ results: v.optional(v.object({ muniCd: v.string() })) });
const MUNI_MAX_BYTES = 1024 * 1024;
const ANSWER_MAX_BYTES = 16 * 1024;

// Municipality names change only with mergers; the 110 KB table is fetched at most once a month per colo.
const muniTable = async () => {
  const response = await fetch(GSI_MUNI, {
    cf: { cacheEverything: true, cacheTtl: MONTH_SECONDS },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);

  return response?.ok ? ((await readCapped(response, MUNI_MAX_BYTES)) ?? '') : '';
};

export const getQuery = v.object({ lat: coordinate, lng: coordinate });

export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const point = roundKm(query);

  if (!inJapanRange(point)) {
    return c.json({ error: 'Outside Japan.' }, 404);
  }

  const cache = await caches.open('geo');

  // `v=2`: entries cached before a sea cell answered 200 `null` hold a 404 for 30 days.
  const key = new Request(
    `${new URL(c.req.url).origin}/api/geo/reverse?lat=${point.lat}&lng=${point.lng}&v=2`,
  );

  const cached = await cache.match(key);

  if (cached) {
    return cached;
  }

  const upstream = await fetch(`${GSI_REVERSE}?lat=${point.lat}&lon=${point.lng}`, {
    signal: AbortSignal.timeout(TIMEOUT_MS),
  }).catch(() => null);

  const answer = v.safeParse(
    gsiAnswer,
    upstream ? await readCappedJson(upstream, ANSWER_MAX_BYTES).catch(() => null) : null,
  );

  if (!upstream?.ok || !answer.success) {
    return c.json({ error: 'GSI reverse geocoder unavailable.' }, 502);
  }

  const muniCd = answer.output.results?.muniCd ?? '';
  const prefecture = prefectureOfMuni(muniCd);
  const municipality = prefecture ? municipalityName(await muniTable(), muniCd) : null;
  const headers = { 'cache-control': `public, max-age=${MONTH_SECONDS}` };

  // Sea and border cells have no municipality. That is an answer, not a missing resource (a 404 is logged as an error by
  // every browser showing a coastal post), and as stable as a hit, so it is cached too.
  const response = prefecture
    ? Response.json({ municipality: municipality ?? '', prefecture } satisfies Place, { headers })
    : Response.json(null, { headers });

  // A missing name means muni.js failed this time; retry on the next request instead of keeping it a month.
  if (!prefecture || municipality) {
    await cache.put(key, response.clone());
  }

  return response;
});
