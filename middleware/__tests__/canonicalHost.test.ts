import { Hono } from 'hono';
import { expect, test, vi } from 'vite-plus/test';
import canonicalHost from '../00.canonical-host.ts';

vi.mock('void/env', () => ({
  env: { AUTH_ORIGINS: 'https://xrp.eco,https://eco.589.workers.dev' },
}));

const app = () => {
  const hono = new Hono();

  hono.use('*', canonicalHost);
  hono.get('*', (c) => c.text(c.req.path));

  return hono;
};

test('the canonical domain passes through without a redirect', async () => {
  const res = await app().request('https://xrp.eco/give?to=1', {
    headers: { host: 'xrp.eco' },
  });

  expect(res.status).toBe(200);
  expect(await res.text()).toBe('/give');
});

test('a listed workers.dev host redirects to the first origin, keeping path and query', async () => {
  const res = await app().request('https://eco.589.workers.dev/relief?x=1', {
    headers: { host: 'eco.589.workers.dev' },
  });

  expect(res.status).toBe(308);
  expect(res.headers.get('location')).toBe('https://xrp.eco/relief?x=1');
});

test.each(['ECO.589.WORKERS.DEV', 'eco.589.workers.dev:443'])(
  'the listed host still redirects when its Host header is %s',
  async (host) => {
    const res = await app().request('https://eco.589.workers.dev/relief', { headers: { host } });

    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://xrp.eco/relief');
  },
);

test('a workers.dev host that is not listed still passes through', async () => {
  const res = await app().request('https://other.workers.dev/', {
    headers: { host: 'other.workers.dev' },
  });

  expect(res.status).toBe(200);
});
