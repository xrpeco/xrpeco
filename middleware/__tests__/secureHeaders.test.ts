import { Hono } from 'hono';
import { expect, test } from 'vite-plus/test';
import securityHeaders from '../00.secure-headers.ts';

test('allows jsDelivr CSP only on /api/docs', async () => {
  const app = new Hono();

  app.use('*', securityHeaders);
  app.get('/api/docs', (c) => c.html('<p>docs</p>'));
  app.get('/', (c) => c.html('<p>home</p>'));

  const docs = await app.request('/api/docs');

  expect(docs.headers.get('content-security-policy')).toContain('https://cdn.jsdelivr.net');

  const home = await app.request('/');

  expect(home.headers.get('content-security-policy')).not.toContain('https://cdn.jsdelivr.net');
});

// /call and the relief voice check record from the microphone; `microphone=()` made getUserMedia fail on every page.
test('lets this origin use the microphone and camera', async () => {
  const app = new Hono();

  app.use('*', securityHeaders);
  app.get('/call', (c) => c.html('<p>call</p>'));

  const policy = (await app.request('/call')).headers.get('permissions-policy');

  expect(policy).toContain('microphone=(self)');
  expect(policy).toContain('camera=(self)');
});

// Docker and `vp dev` show the issuer checks by reading the issuers' DID documents, which the ledger places on xrp.eco.
test('lets any copy of the app read the issuer DID documents on xrp.eco', async () => {
  const app = new Hono();

  app.use('*', securityHeaders);
  app.get('/relief', (c) => c.html('<p>relief</p>'));

  const policy = (await app.request('/relief')).headers.get('content-security-policy') ?? '';
  const connect = policy.split(';').find((directive) => directive.trim().startsWith('connect-src'));

  expect(connect).toContain('https://xrp.eco');
});

// Cloudflare injects its analytics beacon into /api/docs as into every page; Scalar's own policy blocked it.
test('lets the Cloudflare beacon load and report on /api/docs', async () => {
  const app = new Hono();

  app.use('*', securityHeaders);
  app.get('/api/docs', (c) => c.html('<p>docs</p>'));

  const policy = (await app.request('/api/docs')).headers.get('content-security-policy') ?? '';
  const directive = (name: string) =>
    policy.split(';').find((part) => part.trim().startsWith(`${name} `));

  expect(directive('script-src')).toContain('https://static.cloudflareinsights.com');
  expect(directive('connect-src')).toContain('https://cloudflareinsights.com');
});
