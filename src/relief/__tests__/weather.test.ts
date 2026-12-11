import { expect, test, vi } from 'vite-plus/test';
import { allowConsole } from '../../test/console.ts';
import { nearestWeatherCity, readWeather } from '../weather.ts';
import { WEATHER_INDEX, weatherFetch } from './weatherFixture.ts';

const SUMIDA = { lat: 35.71, lng: 139.8 };

// A snapshot of a different run than the index named.
const otherRun: typeof fetch = async (input) =>
  String(input).includes('/snapshots')
    ? Response.json({ runId: 'run_other', sha256: 'b'.repeat(64) })
    : Response.json(WEATHER_INDEX);

test('the zones take the nearest catalog city, and a point far from all of them takes none', () => {
  expect(nearestWeatherCity(SUMIDA)).toBe('tokyo');
  expect(nearestWeatherCity({ lat: 34.4, lng: 132.46 })).toBeNull(); // Hiroshima: Osaka and Fukuoka are over 150 km
});

test('the quote carries the run and its anchored snapshot hash, so it can be checked on Flare', async () => {
  expect(await readWeather(SUMIDA, weatherFetch)).toEqual({
    asOf: '2026-12-11T05:01:33.097Z',
    attribution: 'Powered by Weather Data Market (Wellbian Labs)',
    city: 'tokyo',
    flareTx: '0x925545042a26d986e276f891a6aef107101c5964ef1f795592efe6551be713dd',
    index: { humi: 72, precip: 0, temp: 12, wind: 0.6 },
    provider: 'weathermarket.io',
    runId: 'run_33aP5ka4dv',
    snapshotSha256: 'a56a35e0e5ac2dd2607e911b028c971dd67dc3cb824dde675d2859a71eb3789b',
  });
});

test('an unreadable provider, or a snapshot of another run, quotes nothing instead of failing the oracle', async () => {
  allowConsole('warn', 'relief oracle: weather unread');
  const down = vi.fn<typeof fetch>().mockRejectedValue(new TypeError('fetch failed'));

  expect(await readWeather(SUMIDA, down)).toBeNull();
  expect(await readWeather(SUMIDA, otherRun)).toBeNull();
});
