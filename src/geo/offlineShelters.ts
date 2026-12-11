import { tilesAround, type Hazard, type LatLng } from './geo.ts';

/** The browser cache `/map` keeps shelter tiles in, so it still finds shelters offline. */
export const SHELTER_CACHE = 'shelters';

// The layers a warning most often calls for; the rest are saved when the map opens them online.
const SAVED_HAZARDS: ReadonlyArray<Hazard['id']> = [4, 5, 1];

export const shelterTileUrl = (path: string) => `/api/shelters/${path}`;

/** The tiles "Save now" keeps for offline: a 5 km radius around a point, for earthquake, tsunami and flood. */
export const offlineShelterUrls = (center: LatLng) =>
  SAVED_HAZARDS.flatMap((hazard) =>
    tilesAround(center.lat, center.lng, 5).map(({ x, y }) => shelterTileUrl(`${hazard}/${x}/${y}`)),
  );

export const saveShelterTiles = async (center: LatLng) => {
  const cache = await caches.open(SHELTER_CACHE);
  await cache.addAll(offlineShelterUrls(center));
};

export const shelterTilesSaved = async (center: LatLng) => {
  if (!('caches' in globalThis)) {
    return false;
  }

  const cache = await caches.open(SHELTER_CACHE);
  const hits = await Promise.all(offlineShelterUrls(center).map((url) => cache.match(url)));

  return hits.every(Boolean);
};
