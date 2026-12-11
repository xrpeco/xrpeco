import { Hono } from 'hono';
import { expect, test } from 'vite-plus/test';
import { signedMessage, testWallet } from '../../src/test/fakes.ts';
import limits from '../03.limits.ts';

const donor = testWallet(2).address;

const BUCKETS = ['RATE_READ', 'RATE_STRICT', 'RATE_WRITE'] as const;

// Each binding gets its own limiter, so a test sees which bucket a route counts against and under which key.
const requestWith = (allow: boolean, path: string, init?: RequestInit) => {
  const app = new Hono();
  const hits: Array<{ bucket: string; key: string }> = [];

  app.use('*', limits);
  app.on(['DELETE', 'POST', 'PUT'], '*', (c) => c.json({ ok: true }));
  app.get('/api/anpi', (c) => c.json({ items: [] }));
  app.get('/api/senbazuru', (c) => c.json({ accounts: [] }));
  app.get('*', (c) => c.json({ ok: true }));

  const env = Object.fromEntries(
    BUCKETS.map((bucket) => [
      bucket,
      {
        limit: async ({ key }: { key: string }) => {
          hits.push({ bucket, key });

          return { success: allow };
        },
      },
    ]),
  );

  return { hits, response: app.request(path, init, env) };
};

const post = (ip: string, method = 'POST'): RequestInit => ({
  body: '{}',
  headers: { 'cf-connecting-ip': ip, 'content-type': 'application/json' },
  method,
});

test('returns 429 with retry-after when rate limiter rejects a write', async () => {
  const res = await requestWith(false, '/api/anpi', post('203.0.113.1')).response;

  expect(res.status).toBe(429);
  expect(res.headers.get('retry-after')).toBe('60');
});

test('a rate-limited MCP call gets a JSON-RPC error object, which an MCP client can read', async () => {
  const res = await requestWith(false, '/mcp', post('203.0.113.1')).response;

  expect(res.status).toBe(429);
  expect(res.headers.get('retry-after')).toBe('60');
  expect(await res.json()).toEqual({
    error: { code: -32_000, message: 'Rate limited, retry after 60 s' },
    id: null,
    jsonrpc: '2.0',
  });
});

test.each([
  ['/api/agent', 'RATE_STRICT'],
  ['/api/auth/sign-in/email', 'RATE_STRICT'],
  ['/api/faucet', 'RATE_STRICT'],
  ['/api/senbazuru', 'RATE_STRICT'],
  ['/api/hanko-nft', 'RATE_STRICT'],
  ['/api/push/subscribe', 'RATE_STRICT'],
  ['/api/anpi', 'RATE_WRITE'],
  ['/fate', 'RATE_READ'],
])('a write to %s counts against %s, keyed by IP and path', async (path, bucket) => {
  const { hits, response } = requestWith(true, path, post('203.0.113.1'));

  expect((await response).status).toBe(200);
  expect(hits).toEqual([{ bucket, key: `203.0.113.1 ${path}` }]);
});

test('a signed DELETE is limited like a POST', async () => {
  const { hits, response } = requestWith(false, '/api/anpi', post('203.0.113.1', 'DELETE'));

  expect((await response).status).toBe(429);
  expect(hits).toEqual([{ bucket: 'RATE_WRITE', key: '203.0.113.1 /api/anpi' }]);
});

test('the staff PUT on the residence authority is limited like its POST', async () => {
  const { hits, response } = requestWith(false, '/api/authority', post('203.0.113.1', 'PUT'));

  expect((await response).status).toBe(429);
  expect(hits).toEqual([{ bucket: 'RATE_STRICT', key: '203.0.113.1 /api/authority' }]);
});

test('reading the senbazuru requests is rate limited too', async () => {
  const { hits, response } = requestWith(false, '/api/senbazuru?campaign=c1', {
    headers: { 'cf-connecting-ip': '203.0.113.1' },
  });

  expect((await response).status).toBe(429);
  expect(hits).toEqual([{ bucket: 'RATE_WRITE', key: '203.0.113.1 /api/senbazuru' }]);
});

const postJson = (body: string): RequestInit => ({
  body,
  headers: { 'cf-connecting-ip': '203.0.113.1', 'content-type': 'application/json' },
  method: 'POST',
});

test.each([
  ['/api/anpi', 16 * 1024],
  ['/api/auth/sign-in/email', 4 * 1024],
  ['/api/senbazuru', 4 * 1024],
  ['/api/push/subscribe', 4 * 1024],
  ['/api/simulate', 16 * 1024],
  ['/api/proxy-anpi', 16 * 1024],
  ['/api/news-live', 16 * 1024],
  ['/api/faucet', 16 * 1024],
  ['/mcp', 16 * 1024],
  ['/api/match', 4 * 1024],
  ['/api/post-reports', 4 * 1024],
  ['/api/post-authors', 4 * 1024],
  ['/api/ledger-touch', 1024],
  ['/api/agent', 128 * 1024],
  ['/fate', 256 * 1024],
  ['/fate-live', 128 * 1024],
])('a write to %s takes a %i-byte body and refuses one byte more', async (path, max) => {
  expect((await requestWith(true, path, postJson('x'.repeat(max))).response).status).toBe(200);

  const over = await requestWith(true, path, postJson('x'.repeat(max + 1))).response;

  expect(over.status).toBe(413);
  expect(await over.json()).toEqual({ error: 'too_large' });
});

// The route takes a 1.5 MB photo (2,000,000 base64 characters) and a 1000-character message, 3 bytes a character.
test('a board post with the largest photo and the longest Japanese message gets through', async () => {
  const { k, m, s } = signedMessage(testWallet(1), 'あ'.repeat(1000));
  const body = JSON.stringify({ k, m, photo: 'A'.repeat(2_000_000), s });

  expect((await requestWith(true, '/api/posts', postJson(body)).response).status).toBe(200);
});

test('every address in one IPv6 /64 shares the bucket key', async () => {
  const { hits, response } = requestWith(true, '/api/anpi', post('2001:db8:1:2::abcd'));

  await response;

  expect(hits).toEqual([{ bucket: 'RATE_WRITE', key: '2001:db8:1:2::/64 /api/anpi' }]);
});

// /api/proxy-anpi is rate limited as well, and the limit must not take the etag away.
test.each(['/api/anpi', '/api/proxy-anpi?name=x'])(
  'the revalidated GET %s answers 304 to its own etag and is never cached without revalidation',
  async (path) => {
    const first = await requestWith(true, path).response;
    const etag = first.headers.get('etag') ?? '';

    expect(first.status).toBe(200);
    expect(first.headers.get('cache-control')).toBe('no-cache');
    expect(etag).not.toBe('');

    const again = await requestWith(true, path, { headers: { 'if-none-match': etag } }).response;

    expect(again.status).toBe(304);
  },
);

const get = (ip: string): RequestInit => ({ headers: { 'cf-connecting-ip': ip } });

// Every GET below reaches D1 or an outside service (GSI, Frankfurter, an XRPL node, the toml of an account's domain).
// The key leaves the query out, so a flood of distinct query strings still lands in one bucket.
test.each([
  [`/api/hanko-nft?address=${donor}`, 'RATE_WRITE'],
  [`/api/domain?account=${donor}&fresh=1`, 'RATE_WRITE'],
  ['/api/geo/reverse?lat=35.1&lng=139.2', 'RATE_READ'],
  ['/api/fx?date=2026-11-18', 'RATE_WRITE'],
  ['/api/health', 'RATE_WRITE'],
  ['/api/news?pref=', 'RATE_READ'],
  ['/api/agent-feed', 'RATE_READ'],
  ['/api/disaster?only=quakes', 'RATE_READ'],
  ['/api/auth/passkey/generate-register-options?context=%7B%7D', 'RATE_STRICT'],
  // Every call stores a challenge row in D1 (removed by the daily purge in crons/periodic.ts).
  ['/api/auth/passkey/generate-authenticate-options', 'RATE_WRITE'],
  // Each live stream connect holds a Durable Object named by a client-chosen connection id.
  ['/fate-live?connectionId=0123456789abcdef', 'RATE_WRITE'],
  ['/api/news-live?connectionId=0123456789abcdef', 'RATE_WRITE'],
])('a GET to %s counts against %s, keyed by IP and path', async (url, bucket) => {
  const { hits, response } = requestWith(true, url, get('203.0.113.1'));

  expect((await response).status).toBe(200);
  expect(hits).toEqual([{ bucket, key: `203.0.113.1 ${url.split('?')[0]}` }]);
});

// Hono answers HEAD from the GET handler, so a HEAD that skipped the bucket would run the same D1/XRPL work unmetered.
test.each([
  ['/api/health', 'RATE_WRITE'],
  [`/api/domain?account=${donor}`, 'RATE_WRITE'],
  ['/api/news?pref=', 'RATE_READ'],
  ['/api/shelters/1/3/4', 'RATE_READ'],
])('a HEAD to %s counts against the same bucket as its GET (%s)', async (url, bucket) => {
  const { hits, response } = requestWith(true, url, { ...get('203.0.113.1'), method: 'HEAD' });

  expect((await response).status).toBe(200);
  expect(hits.map((hit) => hit.bucket)).toEqual([bucket]);
});

test('a HEAD over the limit is refused like the GET', async () => {
  const { response } = requestWith(false, '/api/health', { ...get('203.0.113.1'), method: 'HEAD' });

  expect((await response).status).toBe(429);
});

test('every shelter tile shares one bucket, so panning a map does not open a new one per tile', async () => {
  const a = requestWith(true, '/api/shelters/1/3/4', get('203.0.113.1'));
  const b = requestWith(true, '/api/shelters/2/5/6', get('203.0.113.1'));

  await Promise.all([a.response, b.response]);

  expect([...a.hits, ...b.hits]).toEqual([
    { bucket: 'RATE_READ', key: '203.0.113.1 /api/shelters/' },
    { bucket: 'RATE_READ', key: '203.0.113.1 /api/shelters/' },
  ]);
});

// The /tx/:hash page loader asks the full-history node for the transaction on every view, uncached.
test('every /tx/:hash page view shares one bucket per IP', async () => {
  const a = requestWith(true, `/tx/${'A'.repeat(64)}`, get('203.0.113.1'));
  const b = requestWith(true, `/tx/${'B'.repeat(64)}`, get('203.0.113.1'));

  await Promise.all([a.response, b.response]);

  expect([...a.hits, ...b.hits]).toEqual([
    { bucket: 'RATE_READ', key: '203.0.113.1 /tx/' },
    { bucket: 'RATE_READ', key: '203.0.113.1 /tx/' },
  ]);
});

test('reading stamp metadata spends the write bucket, not the strict one a pin spends', async () => {
  const read = requestWith(true, `/api/hanko-nft?address=${donor}&pin=1`, get('203.0.113.1'));

  await read.response;

  expect(read.hits).toEqual([{ bucket: 'RATE_WRITE', key: '203.0.113.1 /api/hanko-nft' }]);
});

test('routes that cost nothing extra are not limited (immutable photo, toml, docs)', async () => {
  const paths = [
    `/api/photos/${'A'.repeat(64)}`,
    '/.well-known/xrp-ledger.toml',
    '/api/docs',
    '/api/challenge',
  ];

  const calls = paths.map((p) => requestWith(true, p, get('203.0.113.1')));

  await Promise.all(calls.map((c) => c.response));

  expect(calls.flatMap((c) => c.hits)).toEqual([]);
});
