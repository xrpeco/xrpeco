import { Hono } from 'hono';
import { expect, test, vi } from 'vite-plus/test';
import { TURNSTILE_DUMMY_TOKEN, TURNSTILE_TOKEN_HEADER } from '../../src/lib/turnstile.ts';
import turnstile from '../03.turnstile.ts';

vi.mock('void/env', () => ({ env: {} }));

const app = new Hono();

app.use('*', turnstile);

app.post('*', (c) => c.json({ ok: true }));

const post = (path: string, token?: string) =>
  app.request(path, {
    headers: token ? { [TURNSTILE_TOKEN_HEADER]: token } : {},
    method: 'POST',
  });

test('the faucet is refused without a Turnstile token, and let through with a valid one', async () => {
  const refused = await post('/api/faucet');

  expect(refused.status).toBe(403);
  expect(await refused.json()).toEqual({ error: 'turnstile_required' });
  expect((await post('/api/faucet', TURNSTILE_DUMMY_TOKEN)).status).toBe(200);
});

test('a route that is not guarded needs no token', async () => {
  expect((await post('/api/anpi')).status).toBe(200);
});

test('only the guarded method is checked: a read of the faucet path passes', async () => {
  const get = new Hono().use('*', turnstile).get('*', (c) => c.json({ ok: true }));

  expect((await get.request('/api/faucet')).status).toBe(200);
});
