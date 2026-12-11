import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET } from '../../../routes/api/shelters/[layer]/[x]/[y].ts';
import { fakeCaches, partialFake } from '../../test/fakes.ts';

// SAFETY: the handler reads the path params and the request URL.
const app = new Hono().get('/api/shelters/:layer/:x/:y', partialFake<typeof GET, Handler>(GET));

beforeEach(() => {
  vi.stubGlobal('caches', fakeCaches().caches);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

test.each(['0/900/400', '9/900/400', '1/1024/400', '1/900/-1', '1/9e2/400', '1/00900/400'])(
  'tile %s is refused before GSI is asked',
  async (tile) => {
    vi.stubGlobal('fetch', vi.fn());

    expect((await app.request(`/api/shelters/${tile}`)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  },
);

test('a tile GSI has no file for is an empty list, cached for a day with the source named', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('', { status: 404 })),
  );

  const res = await app.request('/api/shelters/1/1023/0');

  expect(await res.json()).toEqual([]);
  expect(res.headers.get('cache-control')).toBe('public, max-age=86400');
  expect(res.headers.get('x-data-source')).toBeTruthy();
});

test('a GSI failure is a 502 naming only the status', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('secret stack', { status: 500 })),
  );

  const res = await app.request('/api/shelters/1/900/400');

  expect(res.status).toBe(502);
  expect(await res.text()).not.toContain('secret stack');
});
