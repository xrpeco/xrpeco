import * as v from 'valibot';
import { readCappedJson } from '../lib/readCapped.ts';
import { round, SHELTER_ZOOM, type Shelter } from './geo.ts';

const featureCollection = v.object({
  features: v.array(
    v.object({
      geometry: v.object({ coordinates: v.tuple([v.number(), v.number()]) }),
      properties: v.objectWithRest(
        { address: v.nullish(v.string(), ''), name: v.nullish(v.string(), '') },
        v.unknown(),
      ),
    }),
  ),
});

/** The trimmed list `shelterTile` answers with. */
export const shelterList = v.array(
  v.object({
    a: v.string(),
    h: v.array(v.number()),
    lat: v.number(),
    lng: v.number(),
    n: v.string(),
  }),
);

const LAYERS = [1, 2, 3, 4, 5, 6, 7, 8];
const DAY_SECONDS = 86_400;

/** Credit for GSI's 指定緊急避難場所データ (header values must be ASCII). */
export const SHELTER_SOURCE =
  'Geospatial Information Authority of Japan, designated emergency evacuation sites; https://maps.gsi.go.jp/development/ichiran.html';

// A dense z10 tile is a few hundred KB of GeoJSON.
const TILE_MAX_BYTES = 8 * 1024 * 1024;

/** The cached tile as a Response (502 on a GSI failure); the agent tools call this instead of fetching the route. */
export const shelterTile = async (
  origin: string,
  tile: { layer: number; x: number; y: number },
): Promise<Response> => {
  const cache = await caches.open('shelters');

  // Keyed by the parsed tile, so a query string or zero-padded number cannot bypass the cache and reach GSI.
  const key = new Request(`${origin}/api/shelters/${tile.layer}/${tile.x}/${tile.y}`);

  const cached = await cache.match(key);

  if (cached) {
    return cached;
  }

  const upstream = await fetch(
    `https://cyberjapandata.gsi.go.jp/xyz/skhb0${tile.layer}/${SHELTER_ZOOM}/${tile.x}/${tile.y}.geojson`,
    { signal: AbortSignal.timeout(8000) },
  ).catch(() => null);

  if (!upstream || (!upstream.ok && upstream.status !== 404)) {
    return Response.json(
      { error: `GSI returned ${upstream?.status ?? 'no answer'}` },
      { status: 502 },
    );
  }

  const parsed =
    upstream.status === 404
      ? null
      : v.safeParse(
          featureCollection,
          await readCappedJson(upstream, TILE_MAX_BYTES).catch(() => null),
        );

  if (parsed && !parsed.success) {
    return Response.json({ error: 'GSI returned unreadable GeoJSON' }, { status: 502 });
  }

  const shelters: Array<Shelter> = (parsed?.output.features ?? []).map(
    ({ geometry, properties }) => ({
      a: properties.address,
      h: LAYERS.filter((layer) => properties[`disaster${layer}`] === 1),
      lat: round(geometry.coordinates[1], 6),
      lng: round(geometry.coordinates[0], 6),
      n: properties.name,
    }),
  );

  const response = Response.json(shelters, {
    // GSI's terms ask every reuse of its shelter data to name the source. The body stays a bare array for the map.
    headers: {
      'cache-control': `public, max-age=${DAY_SECONDS}`,
      'x-data-source': SHELTER_SOURCE,
    },
  });

  await cache.put(key, response.clone());

  return response;
};
