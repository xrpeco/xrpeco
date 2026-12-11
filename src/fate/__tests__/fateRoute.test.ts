import { type Handler, Hono } from 'hono';
import { expect, test, vi } from 'vite-plus/test';
import { GET, POST } from '../../../routes/fate.ts';
import { partialFake } from '../../test/fakes.ts';
import { OPERATIONS_MAX } from '../pageArgs.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: new Proxy({}, { get: () => undefined }) }));

vi.mock('void/storage', () => ({ storage: {} }));

// SAFETY: the handlers read the request and the Hono response helpers; they never redirect.
const app = new Hono()
  .get('/fate', partialFake<typeof GET, Handler>(GET))
  .post('/fate', partialFake<typeof POST, Handler>(POST));

const operations = (count: number) =>
  Array.from({ length: count }, (_, index) => ({
    args: { first: 1 },
    id: `op${index}`,
    kind: 'list',
    name: 'campaigns',
    select: ['id'],
  }));
// The clamp, the body cap and the rate limit sit on POST only, so GET must not reach the batch executor.
test('GET /fate is refused, so it cannot skip the page-size clamp and the limits on POST', async () => {
  const res = await app.request('/fate', { method: 'GET' });

  expect(res.status).toBe(405);
  expect(res.headers.get('allow')).toBe('POST');
});

test('a POST with more operations than one page can batch is refused before any runs', async () => {
  const res = await app.request('/fate', {
    body: JSON.stringify({ operations: operations(OPERATIONS_MAX + 1), version: 3 }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect(res.status).toBe(413);
});
