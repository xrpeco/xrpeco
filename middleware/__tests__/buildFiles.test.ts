import { type Handler, Hono } from 'hono';
import { expect, test } from 'vite-plus/test';
import { partialFake } from '../../src/test/fakes.ts';
import buildFiles from '../01.build-files.ts';

// The client build's module graph stays an uploaded asset for Void's own SSR read, which never passes middleware.
test('the Vite module graph is 404 to visitors and other paths reach the route', async () => {
  const app = new Hono();

  app.use('*', partialFake<typeof buildFiles, Handler>(buildFiles));
  app.get('/x', (c) => c.text('ok'));

  const blocked = await app.request('/.vite/manifest.json');
  expect(blocked.status).toBe(404);

  const allowed = await app.request('/x');
  expect(allowed.status).toBe(200);
  expect(await allowed.text()).toBe('ok');
});
