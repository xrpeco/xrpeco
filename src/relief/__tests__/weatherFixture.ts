// Trimmed from weathermarket.io's live answers on 2026-12-11 (GET /api/v1/index?city=tokyo and
// /api/v1/index/snapshots?runId=run_33aP5ka4dv), keeping the fields src/relief/weather.ts reads.
export const WEATHER_INDEX = {
  asOf: '2026-12-11T05:01:33.097Z',
  cities: [
    {
      city: 'tokyo',
      cityName: '도쿄',
      date: '2026-12-11',
      index: { humi: 72, precip: 0, temp: 12, wind: 0.6 },
      tdi: 52.5,
      wdi: 41.1,
    },
  ],
  runId: 'run_33aP5ka4dv',
};

export const WEATHER_SNAPSHOT = {
  anchorOfRecord: 'flare',
  date: '2026-12-11',
  flare: {
    chainId: 14,
    txHash: '0x925545042a26d986e276f891a6aef107101c5964ef1f795592efe6551be713dd',
  },
  runId: 'run_33aP5ka4dv',
  sha256: 'a56a35e0e5ac2dd2607e911b028c971dd67dc3cb824dde675d2859a71eb3789b',
};

/** Answers as the provider does: the index for `?city=`, the snapshot for `?runId=`. */
export const weatherFetch: typeof fetch = async (input) => {
  const url = new URL(String(input));

  return url.pathname.endsWith('/snapshots')
    ? Response.json(WEATHER_SNAPSHOT)
    : Response.json(WEATHER_INDEX);
};
