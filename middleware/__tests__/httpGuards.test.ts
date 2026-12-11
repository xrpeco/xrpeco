import { Hono } from 'hono';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import canonicalHost from '../00.canonical-host.ts';
import publicCors from '../02.cors.ts';

const env = vi.hoisted(() => ({ AUTH_ORIGINS: undefined as string | undefined }));

vi.mock('void/env', () => ({ env }));

afterEach(() => {
  env.AUTH_ORIGINS = undefined;
});

const hostApp = new Hono();
hostApp.use('*', canonicalHost);
hostApp.all('*', (c) => c.text('served'));

test('the old workers.dev host sends every request to the custom domain, keeping path, query and method', async () => {
  env.AUTH_ORIGINS = 'https://xrp.eco,https://eco.example.workers.dev';

  const get = await hostApp.request('https://eco.example.workers.dev/c/box?lang=en');
  const post = await hostApp.request('https://eco.example.workers.dev/mcp', {
    body: '{}',
    method: 'POST',
  });

  expect(get.status).toBe(308);
  expect(get.headers.get('location')).toBe('https://xrp.eco/c/box?lang=en');
  expect(post.status).toBe(308);
  expect(post.headers.get('location')).toBe('https://xrp.eco/mcp');
  expect(await (await hostApp.request('https://xrp.eco/c/box')).text()).toBe('served');
});

test.each([
  [
    'before the switch, when the workers.dev host is still first',
    'https://eco.example.workers.dev,https://xrp.eco',
    'https://eco.example.workers.dev/',
  ],
  [
    'a preview URL, which is never listed',
    'https://xrp.eco,https://eco.example.workers.dev',
    'https://abc123-eco.example.workers.dev/',
  ],
  [
    'localhost while filming with the custom domain first',
    'https://xrp.eco,http://localhost:58400',
    'http://localhost:58400/',
  ],
  ['an unset list', undefined, 'https://eco.example.workers.dev/'],
])('nothing is redirected %s', async (_case, origins, url) => {
  env.AUTH_ORIGINS = origins;

  expect((await hostApp.request(url)).status).toBe(200);
});

test('applies CORS and preflight only to public discovery routes', async () => {
  const app = new Hono();

  app.use('*', publicCors);
  app.get('/.well-known/xrp-ledger.toml', (c) => c.text('ok'));
  app.get('/api/anpi', (c) => c.json({ ok: true }));
  app.get('/api/hanko-nft', (c) => c.json({ nftType: 'art.v0' }));
  app.get('/did/:address', (c) => c.json({ id: c.req.param('address') }));
  app.get('/.well-known/did-configuration.json', (c) => c.json({ ok: true }));

  const preflight = await app.request('/.well-known/xrp-ledger.toml', {
    headers: { 'access-control-request-method': 'GET', origin: 'https://xrpscan.com' },
    method: 'OPTIONS',
  });

  expect(preflight.status).toBe(204);
  expect(preflight.headers.get('access-control-allow-origin')).toBe('*');

  const privateRoute = await app.request('/api/anpi', {
    headers: { origin: 'https://evil.example' },
  });

  expect(privateRoute.headers.get('access-control-allow-origin')).toBeNull();

  // NFT viewers and explorers read the Hanko book's metadata and cover from their own pages.
  const metadata = await app.request('/api/hanko-nft', {
    headers: { origin: 'https://xrpscan.com' },
  });

  expect(metadata.headers.get('access-control-allow-origin')).toBe('*');

  // Another origin's verifier reads the issuer's DID and VC documents; a preflight must be answered too.
  const did = await app.request('/did/rIssuer', { headers: { origin: 'https://xrpscan.com' } });
  expect(did.headers.get('access-control-allow-origin')).toBe('*');

  const didPreflight = await app.request('/did/rIssuer', {
    headers: { 'access-control-request-method': 'GET', origin: 'https://xrpscan.com' },
    method: 'OPTIONS',
  });
  expect(didPreflight.status).toBe(204);
  expect(didPreflight.headers.get('access-control-allow-origin')).toBe('*');

  const configuration = await app.request('/.well-known/did-configuration.json', {
    headers: { origin: 'https://xrpscan.com' },
  });
  expect(configuration.headers.get('access-control-allow-origin')).toBe('*');
});
