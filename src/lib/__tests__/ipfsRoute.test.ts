import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { POST as pinToIpfs } from '../../../routes/api/ipfs.ts';
import { partialFake } from '../../test/fakes.ts';
import { kvStore } from '../../test/voidKv.ts';

vi.mock('void/kv', () => import('../../test/voidKv.ts'));

vi.mock('void/env', () => ({
  env: { PINATA_GATEWAY: 'https://gateway.pinata.cloud/ipfs', PINATA_JWT: 'jwt' },
}));

const pinAs = (id: string) =>
  new Hono<{ Variables: { user: { emailVerified: boolean; id: string } } }>()
    .use(async (c, next) => {
      c.set('user', { emailVerified: true, id });
      await next();
    })
    .post('/api/ipfs', partialFake<typeof pinToIpfs, Handler>(pinToIpfs))
    .request('/api/ipfs', {
      body: JSON.stringify({ content: { box: 'fresh' }, name: 'box.json' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-12-08T03:00:00Z') });
  vi.stubGlobal(
    'fetch',
    vi.fn(() =>
      Promise.resolve(
        Response.json({ IpfsHash: 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi' }),
      ),
    ),
  );
});

afterEach(() => {
  kvStore.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('one user who spent their daily slice cannot pin more, while another user still can', async () => {
  kvStore.set('ipfs:pins:2026-12-08:u1', '20');

  expect((await pinAs('u1')).status).toBe(502);
  expect((await pinAs('u2')).status).toBe(201);
});
