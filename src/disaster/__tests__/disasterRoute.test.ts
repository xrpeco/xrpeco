import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET } from '../../../routes/api/disaster.ts';
import { fakeCaches, partialFake } from '../../test/fakes.ts';
import warningSample from './fixtures/jma-warning-130000.json';
import quakeSample from './fixtures/p2p-551.json';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// SAFETY: the handler reads only the validated query.
const app = new Hono().get('/api/disaster', partialFake<typeof GET, Handler>(GET));

const upstream = vi.fn<(url: string) => Response>();

const allUp = (url: string) =>
  url.includes('p2pquake')
    ? Response.json(quakeSample)
    : url.includes('/warning/')
      ? Response.json(warningSample)
      : Response.json({ offices: {} });

beforeEach(() => {
  vi.stubGlobal('caches', fakeCaches().caches);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => upstream(url)),
  );
  upstream.mockReset();
  upstream.mockImplementation(allUp);
});

const QUAKE_CACHE = 'public, max-age=180, stale-while-revalidate=600';

test('a prefecture report carries quakes, JMA warnings and boxes, cached for 3 minutes', async () => {
  const res = await app.request(`/api/disaster?prefecture=${encodeURIComponent('東京都')}`);
  const body = await res.json();

  expect(res.headers.get('cache-control')).toBe(QUAKE_CACHE);
  expect(body).toMatchObject({
    jma: { data: { warnings: expect.any(Array) } },
    p2p: expect.anything(),
  });
});

test('the map overlay asks P2P only and answers just the quakes', async () => {
  const res = await app.request('/api/disaster?only=quakes');

  expect(res.headers.get('cache-control')).toBe(QUAKE_CACHE);
  expect(Object.keys(await res.json())).toEqual(['p2p']);
  expect(upstream.mock.calls.every(([url]) => url.includes('p2pquake'))).toBe(true);
});

test('a source that is down is null in the answer, without its error text', async () => {
  upstream.mockImplementation((url) =>
    url.includes('p2pquake') ? new Response('upstream stack trace', { status: 503 }) : allUp(url),
  );

  const res = await app.request(`/api/disaster?prefecture=${encodeURIComponent('東京都')}`);
  const body = await res.text();

  expect(res.status).toBe(200);
  expect(JSON.parse(body).p2p).toBeNull();
  expect(body).not.toContain('upstream stack trace');
});

test.each(['', 'prefecture=Atlantis', 'only=warnings', `prefecture=${encodeURIComponent('東京')}`])(
  '?%s is refused before any upstream call',
  async (query) => {
    expect((await app.request(`/api/disaster?${query}`)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  },
);
