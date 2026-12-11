import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET } from '../../../routes/api/domain.ts';
import { fakeCaches, fakeLedger, partialFake, testWallet } from '../../test/fakes.ts';

const { ledger } = vi.hoisted(() => ({ ledger: { reads: 0 } }));

const account = testWallet(3).address;
const domainHex = Buffer.from('issuer.example').toString('hex').toUpperCase();

vi.mock('../serverClient.ts', () => ({
  serverClient: () =>
    fakeLedger({
      account_info: () => {
        ledger.reads += 1;

        return { account_data: { Domain: domainHex } };
      },
    }).client,
}));

vi.mock('void/env', () => ({ env: { XRPL_NETWORK: 'xrpl:testnet' } }));

// SAFETY: the handler reads the query, the request URL and sets one header.
const app = new Hono().get('/api/domain', partialFake<typeof GET, Handler>(GET));

beforeEach(() => {
  ledger.reads = 0;
  vi.stubGlobal('caches', fakeCaches().caches);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response(`[[ACCOUNTS]]\naddress = "${account}"\nnetwork = "testnet"\n`)),
  );
});

test('a listed account answers verified', async () => {
  const res = await app.request(`http://eco.test/api/domain?account=${account}`);

  expect(await res.json()).toEqual({ domain: 'issuer.example', status: 'verified' });
});

test('`fresh` skips the browser cache but not ours, so it cannot multiply ledger reads', async () => {
  await app.request(`http://eco.test/api/domain?account=${account}`);
  await app.request(`http://eco.test/api/domain?account=${account}&fresh=1`);
  await app.request(`http://eco.test/api/domain?account=${account}&fresh=2`);

  expect(ledger.reads).toBe(1);
});

test.each(['', 'account=rNotAnAddress', 'account=issuer.example'])(
  '?%s is refused before the ledger or the domain is asked',
  async (query) => {
    expect((await app.request(`http://eco.test/api/domain?${query}`)).status).toBe(400);
    expect(ledger.reads).toBe(0);
    expect(fetch).not.toHaveBeenCalled();
  },
);

test('an answer is cached for 10 minutes', async () => {
  const res = await app.request(`http://eco.test/api/domain?account=${account}`);

  expect(res.headers.get('cache-control')).toBe('public, max-age=600');
});

test('a refused query is not cached', async () => {
  const res = await app.request('http://eco.test/api/domain?account=rNotAnAddress');

  expect(res.headers.get('cache-control')).toBeNull();
});
