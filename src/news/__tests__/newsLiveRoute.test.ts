import { type Handler, Hono } from 'hono';
import { expect, test, vi } from 'vite-plus/test';
import { POST } from '../../../routes/api/news-live.ts';
import { partialFake } from '../../test/fakes.ts';

// SAFETY: the stream reads the request, `c.get('user')` and `c.env`, all of which Hono provides.
const app = new Hono().post('/api/news-live', partialFake<typeof POST, Handler>(POST));

// The Durable Object behind Void's live streams; a refused topic must never reach it.
const liveObject = () => {
  const fetch = vi.fn(async () => Response.json({ accepted: [], results: [] }));

  return {
    env: { VOID_LIVE: { get: () => ({ fetch }), idFromName: (name: string) => name } },
    fetch,
  };
};

const subscribe = (topic: string, env: ReturnType<typeof liveObject>['env']) =>
  app.request(
    '/api/news-live',
    {
      body: JSON.stringify({
        connectionId: 'connection-0123456789',
        operations: [{ id: 'sub-1', kind: 'subscribe', topic }],
      }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    },
    env,
  );

test.each(['campaign:box-1', 'user:abc', 'anpi:rAddress'])(
  'an anonymous subscribe to %s is refused before the live object is asked',
  async (topic) => {
    const live = liveObject();

    const body = JSON.stringify(await (await subscribe(topic, live.env)).json());

    expect(body).toContain('FORBIDDEN');
    expect(live.fetch).not.toHaveBeenCalled();
  },
);

test('an anonymous subscribe to a news topic reaches the live object', async () => {
  const live = liveObject();

  await subscribe('news:熊本県', live.env);

  expect(live.fetch).toHaveBeenCalledOnce();
});
