import { Hono } from 'hono';
import { expect, test } from 'vite-plus/test';
import stampId from '../00.request-id.ts';
import fallback from '../04.fallback.ts';

const app = new Hono();

app.use('*', stampId, fallback);

app.get('/api/boom', (c) => c.text('upstream exploded', 502));

app.notFound((c) => c.html('<h1>Not found</h1>', 404));

// The request id is Cloudflare's Ray ID, so one id a person quotes finds the request in both logs.
const RAY = { 'cf-ray': '8e1f3c2a9b7d4e10-NRT' };

test('an API path that found nothing answers JSON with the path and the Ray ID', async () => {
  const res = await app.request('/api/missing', { headers: RAY });

  expect(res.status).toBe(404);
  expect(res.headers.get('x-request-id')).toBe('8e1f3c2a9b7d4e10-NRT');
  expect(await res.json()).toEqual({
    error: 'not_found',
    path: '/api/missing',
    requestId: '8e1f3c2a9b7d4e10-NRT',
  });
});

test('a browser keeps the HTML page for a 404', async () => {
  const res = await app.request('/missing', { headers: { accept: 'text/html' } });

  expect(res.status).toBe(404);
  expect(await res.text()).toContain('<h1>');
});

test('a 5xx keeps its status and hides the upstream text from API clients', async () => {
  const res = await app.request('/api/boom', { headers: RAY });

  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'server_error', requestId: '8e1f3c2a9b7d4e10-NRT' });
});

test('a trailing slash redirects on this site only', async () => {
  const get = await app.request('/api/missing/');
  const post = await app.request('/api/missing/', { method: 'POST' });
  const other = await app.request('//evil.example/');

  expect(get.status).toBe(301);
  expect(new URL(get.headers.get('location') ?? '').pathname).toBe('/api/missing');
  expect(post.status).toBe(308);
  expect(other.status).toBe(404);
  expect(other.headers.get('location')).toBeNull();
});
