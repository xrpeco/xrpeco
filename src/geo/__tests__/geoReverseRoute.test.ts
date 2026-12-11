import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET } from '../../../routes/api/geo/reverse.ts';
import { fakeCaches, partialFake } from '../../test/fakes.ts';

// SAFETY: the handler reads the query and the request URL.
const app = new Hono().get('/api/geo/reverse', partialFake<typeof GET, Handler>(GET));

const MUNI_JS = `GSI.MUNI_ARRAY["43513"] = '43,熊本県,43513,球磨村';`;

// GSI answers: the reverse geocoder, then muni.js for the name.
const gsi = (answer: () => Response, muni: () => Response = () => new Response(MUNI_JS)) =>
  vi.fn(async (url: string) => (url.includes('muni.js') ? muni() : answer()));

const KUMA = '/api/geo/reverse?lat=32.25&lng=130.75';

beforeEach(() => {
  vi.stubGlobal('caches', fakeCaches().caches);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test('a point in Japan answers its prefecture and municipality, cached for a month', async () => {
  vi.stubGlobal(
    'fetch',
    gsi(() => Response.json({ results: { muniCd: '43513' } })),
  );

  const res = await app.request(KUMA);

  expect(await res.json()).toEqual({ municipality: '球磨村', prefecture: '熊本県' });
  expect(res.headers.get('cache-control')).toBe('public, max-age=2592000');
});

test('a sea cell answers null, and the answer is cached', async () => {
  const fetchMock = gsi(() => Response.json({}));
  vi.stubGlobal('fetch', fetchMock);

  const first = await app.request(KUMA);
  const second = await app.request(KUMA);

  expect(first.status).toBe(200);
  expect(await second.json()).toBeNull();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('the same km cell is answered from the cache', async () => {
  const fetchMock = gsi(() => Response.json({ results: { muniCd: '43513' } }));
  vi.stubGlobal('fetch', fetchMock);

  await app.request(KUMA);
  await app.request('/api/geo/reverse?lat=32.2512&lng=130.7509');

  expect(fetchMock.mock.calls.filter(([url]) => !url.includes('muni.js'))).toHaveLength(1);
});

test('without muni.js the prefecture still answers, and the next request asks again', async () => {
  const fetchMock = gsi(
    () => Response.json({ results: { muniCd: '43513' } }),
    () => new Response('', { status: 503 }),
  );
  vi.stubGlobal('fetch', fetchMock);

  const res = await app.request(KUMA);
  await app.request(KUMA);

  expect(await res.json()).toEqual({ municipality: '', prefecture: '熊本県' });
  expect(fetchMock.mock.calls.filter(([url]) => !url.includes('muni.js'))).toHaveLength(2);
});

test.each([
  ['a network failure', () => Promise.reject(new TypeError('connect ECONNREFUSED 10.0.0.1'))],
  ['an error status', () => Promise.resolve(new Response('internal stack trace', { status: 500 }))],
  ['an unexpected shape', () => Promise.resolve(Response.json({ results: { muniCd: 43_513 } }))],
])('%s at GSI is a 502 without the upstream text', async (_name, answer) => {
  vi.stubGlobal('fetch', vi.fn(answer));

  const res = await app.request(KUMA);

  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'GSI reverse geocoder unavailable.' });
});

test('a point outside Japan is a 404 and never reaches GSI', async () => {
  vi.stubGlobal('fetch', vi.fn());

  expect((await app.request('/api/geo/reverse?lat=48.85&lng=2.35')).status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
});

test.each(['lat=32.25', 'lat=1e2&lng=130', 'lat=32.25&lng=130.75%26x%3D1', 'lat=1234&lng=130'])(
  '%s is refused before any fetch',
  async (query) => {
    vi.stubGlobal('fetch', vi.fn());

    expect((await app.request(`/api/geo/reverse?${query}`)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  },
);
