import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET } from '../../../routes/api/agent-feed.ts';
import { partialFake } from '../../test/fakes.ts';

const { runTool } = vi.hoisted(() => ({
  runTool: vi.fn<typeof import('../tools.ts').runTool>(),
}));

vi.mock('void/env', () => ({ env: { XRPL_NETWORK: 'xrpl:testnet' } }));
vi.mock('../tools.ts', () => ({ runTool }));

const app = new Hono().get('/api/agent-feed', partialFake<typeof GET, Handler>(GET));

beforeEach(() => {
  runTool.mockReset();
});

test('agent-feed serves campaigns under CC0-1.0 with free-goodwill pricing and public cache', async () => {
  runTool.mockResolvedValue({
    args: {},
    name: 'find_campaigns',
    result: [{ id: 'box-1', title: 'Kumamoto' }],
  });

  const res = await app.request('https://xrp.eco/api/agent-feed');

  expect(res.status).toBe(200);
  expect(res.headers.get('cache-control')).toContain('public');
  expect(await res.json()).toMatchObject({
    campaigns: [{ id: 'box-1', title: 'Kumamoto' }],
    license: 'CC0-1.0',
    pricing: 'free-goodwill',
  });
});

test('agent-feed returns 502 when find_campaigns fails', async () => {
  runTool.mockResolvedValue({ args: {}, error: 'db unavailable', name: 'find_campaigns' });

  const res = await app.request('https://xrp.eco/api/agent-feed');

  expect(res.status).toBe(502);
  expect(await res.json()).toEqual({ error: 'db unavailable' });
});
