import * as v from 'valibot';

// Weather for the damage oracle, from Weather Data Market (Wellbian Labs): a consensus of several feeds per city,
// whose every collection run is hashed and anchored on Flare, so the value the attestation quotes can be checked
// against the anchor without trusting this app or the seller. It is context only: no ward's score or tier reads it.
// The free tier (no account, 120 calls an hour) allows showing the current value with attribution, not settling on it
// or building a history from it, which is why it stays out of the score.
// KWeather's own gateway also lists these cities, but some answer `source: "stale"` and Fukuoka's coordinates there
// are Toyama's; its shared test key must also stay out of this public repository.
const API = 'https://weathermarket.io/api/v1';

export const WEATHER_ATTRIBUTION = 'Powered by Weather Data Market (Wellbian Labs)';

// The Japanese cities of its catalog (GET /api/v1/cities, timezone Asia/Tokyo).
const CITIES = [
  { lat: 35.68, lng: 139.69, slug: 'tokyo' },
  { lat: 34.69, lng: 135.5, slug: 'osaka' },
  { lat: 35.18, lng: 136.91, slug: 'nagoya' },
  { lat: 33.59, lng: 130.4, slug: 'fukuoka' },
  { lat: 43.06, lng: 141.35, slug: 'sapporo' },
] as const;

// Beyond this the nearest catalog city says little about the area: a flat-earth distance is enough at this scale.
const MAX_DISTANCE_KM = 150;

export const nearestWeatherCity = ({ lat, lng }: { lat: number; lng: number }) => {
  const kmPerDegree = 111;
  const distance = (city: (typeof CITIES)[number]) =>
    Math.hypot(
      (city.lat - lat) * kmPerDegree,
      (city.lng - lng) * kmPerDegree * Math.cos((lat * Math.PI) / 180),
    );
  const [nearest] = [...CITIES].sort((a, b) => distance(a) - distance(b));

  return distance(nearest) <= MAX_DISTANCE_KM ? nearest.slug : null;
};

const indexSchema = v.object({
  asOf: v.string(),
  cities: v.pipe(
    v.array(
      v.object({
        city: v.string(),
        date: v.string(),
        index: v.object({
          humi: v.number(),
          precip: v.number(),
          temp: v.number(),
          wind: v.number(),
        }),
      }),
    ),
    v.minLength(1),
  ),
  runId: v.string(),
});

const snapshotSchema = v.object({
  flare: v.nullish(v.object({ txHash: v.string() })),
  runId: v.string(),
  sha256: v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/i)),
});

export type WeatherEvidence = {
  asOf: string;
  attribution: string;
  city: string;
  /** Flare transaction that anchored `snapshotSha256`, when the provider reports one. */
  flareTx: string | null;
  /** The consensus at `asOf` exactly as the provider names it; its documentation states no units, so none are added. */
  index: { humi: number; precip: number; temp: number; wind: number };
  provider: 'weathermarket.io';
  runId: string;
  snapshotSha256: string;
};

/**
 * The current consensus for the catalog city nearest the point, with the run's anchored snapshot hash. Null when no
 * city is near or the provider cannot be read: the oracle then lists weather as unavailable, as it did before.
 */
export const readWeather = async (
  point: { lat: number; lng: number },
  fetcher: typeof fetch = fetch,
): Promise<WeatherEvidence | null> => {
  const city = nearestWeatherCity(point);

  if (!city) {
    return null;
  }

  try {
    const index = v.parse(
      indexSchema,
      await (
        await fetcher(`${API}/index?city=${city}`, { signal: AbortSignal.timeout(10_000) })
      ).json(),
    );
    const row = index.cities.find((item) => item.city === city);

    if (!row) {
      return null;
    }

    const snapshot = v.parse(
      snapshotSchema,
      await (
        await fetcher(`${API}/index/snapshots?runId=${encodeURIComponent(index.runId)}`, {
          signal: AbortSignal.timeout(10_000),
        })
      ).json(),
    );

    if (snapshot.runId !== index.runId) {
      return null;
    }

    return {
      asOf: index.asOf,
      attribution: WEATHER_ATTRIBUTION,
      city,
      flareTx: snapshot.flare?.txHash ?? null,
      provider: 'weathermarket.io',
      runId: index.runId,
      snapshotSha256: snapshot.sha256.toLowerCase(),
      index: row.index,
    };
  } catch (error) {
    // eslint-disable-next-line no-console -- the only trace of why the attestation lists weather as unavailable
    console.warn('relief oracle: weather unread', error);

    return null;
  }
};
