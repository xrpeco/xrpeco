import { type Handler, Hono } from 'hono';
import { expect, test } from 'vite-plus/test';
import { GET } from '../../../routes/api/geo/index.ts';
import { partialFake } from '../../test/fakes.ts';

// SAFETY: the handler reads only `c.req.raw.cf`.
const app = new Hono().get('/api/geo', partialFake<typeof GET, Handler>(GET));

const withCf = (cf?: {
  country: unknown;
  latitude: unknown;
  longitude?: string;
  regionCode?: string;
}) => app.request(Object.assign(new Request('http://eco.test/api/geo'), cf ? { cf } : {}));

test('a Japanese visitor gets the prefecture and a point rounded to about 10 km, never cached', async () => {
  const res = await withCf({
    country: 'JP',
    latitude: '35.68951',
    longitude: '139.69171',
    regionCode: '13',
  });

  expect(res.headers.get('cache-control')).toBe('private, no-store');
  expect(await res.json()).toEqual({ lat: 35.7, lng: 139.7, prefecture: '東京都' });
});

test('outside Japan the region code names no prefecture', async () => {
  const res = await withCf({ country: 'US', latitude: '40.7', longitude: '-74', regionCode: '13' });

  expect(await res.json()).toEqual({ lat: 40.7, lng: -74, prefecture: null });
});

test.each([
  ['no cf object (local dev)', undefined],
  ['a cf object of the wrong shape', { country: 81, latitude: 35 }],
])('%s answers all nulls', async (_name, cf) => {
  expect(await (await withCf(cf)).json()).toEqual({ lat: null, lng: null, prefecture: null });
});
