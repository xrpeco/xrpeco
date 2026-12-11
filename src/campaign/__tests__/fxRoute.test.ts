import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET } from '../../../routes/api/fx.ts';
import { partialFake } from '../../test/fakes.ts';

// SAFETY: the handler reads the query and sets a header; Void's context adds members it never touches here.
const app = new Hono().get('/api/fx', partialFake<typeof GET, Handler>(GET));

const frankfurter = (body: unknown) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T03:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the ECB rate is read from Frankfurter and rounded to the sen', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => frankfurter({ date: '2026-12-07', rates: { JPY: 155.4321 } })),
  );

  const res = await app.request('/api/fx?date=2026-12-07');

  expect(await res.json()).toMatchObject({
    date: '2026-12-07',
    rateJpy: 155.43,
    source: 'ecb-frankfurter',
  });
});

test('a future date asks Frankfurter for today', async () => {
  const fetchMock = vi.fn(async () => frankfurter({ date: '2026-12-08', rates: { JPY: 155 } }));
  vi.stubGlobal('fetch', fetchMock);

  await app.request('/api/fx?date=2027-01-15');

  expect(fetchMock).toHaveBeenCalledWith(
    'https://api.frankfurter.app/2026-12-08?from=USD&to=JPY',
    expect.anything(),
  );
});

test('without Frankfurter the answer is marked as a fallback reference', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('network down');
    }),
  );

  const res = await app.request('/api/fx?date=2026-12-07');

  expect(await res.json()).toMatchObject({ date: '2026-12-07', source: 'fallback-reference' });
});

test('an answer Frankfurter shaped differently is a fallback reference too', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => frankfurter({ date: '2026-12-07', rates: {} })),
  );

  const res = await app.request('/api/fx?date=2026-12-07');

  expect(await res.json()).toMatchObject({ source: 'fallback-reference' });
});

test('a date not in YYYY-MM-DD form is refused', async () => {
  vi.stubGlobal('fetch', vi.fn());

  const res = await app.request('/api/fx?date=12%2F07%2F2026');

  expect(res.status).toBe(400);
  expect(fetch).not.toHaveBeenCalled();
});

test('a rate is cached for an hour and keeps the peg note', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => frankfurter({ date: '2026-12-07', rates: { JPY: 155 } })),
  );

  const res = await app.request('/api/fx?date=2026-12-07');

  expect(res.headers.get('cache-control')).toBe('public, max-age=3600');
  expect(await res.json()).toMatchObject({
    pair: 'RLUSD/JPY',
    pegNote: expect.stringContaining('1:1'),
  });
});
