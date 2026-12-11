import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET, POST } from '../../../routes/api/proxy-anpi.ts';
import { partialFake, signedMessage, testWallet } from '../../test/fakes.ts';
import { type ProxyAnpiFields, proxyAnpiMessage, type StoredProxyReport } from '../anpi.ts';

type Entry = { metadata?: { at: number }; ttl?: number; value: StoredProxyReport };

const { stores } = vi.hoisted(() => ({ stores: new Map<string, Map<string, Entry>>() }));

// A KV namespace as Cloudflare lists it: keys in lexicographic order, a `cursor` to continue, and a page that may
// hold fewer keys than the `limit` asked for. Pages of 50 here, so a flood of 60 signers reaches a second page; with
// the route's own page of 1000, a test would need a thousand signatures to get there.
vi.mock('void/kv', () => ({
  kv: {
    map: (prefix: string) => {
      const store = stores.get(prefix) ?? new Map<string, Entry>();

      stores.set(prefix, store);

      return {
        delete: async (key: string) => void store.delete(key),
        get: async (key: string) => store.get(key)?.value ?? null,
        list: async ({ cursor, limit = 1000 }: { cursor?: string; limit?: number } = {}) => {
          const names = [...store.keys()].toSorted();
          const from = cursor ? Number(cursor) : 0;
          const next = from + Math.min(limit, 50);
          const page = names.slice(from, next);

          return {
            cursor: next < names.length ? String(next) : undefined,
            keys: page.map((name) => ({ metadata: store.get(name)?.metadata, name })),
            list_complete: next >= names.length,
          };
        },
        put: async (
          key: string,
          value: StoredProxyReport,
          options?: { metadata?: { at: number }; ttl?: number },
        ) => void store.set(key, { metadata: options?.metadata, ttl: options?.ttl, value }),
      };
    },
  },
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: { ECO_CHALLENGE_SECRET: 'a-test-secret-for-tombstone-keys' } }));

const now = 1_795_000_000;
const NAME = 'Taro Yamada';

// SAFETY: the routes read only the request and answer with `c.json`; Void's context adds typed redirect overloads
// a bare Hono context lacks, and these handlers never redirect.
const app = new Hono()
  .get('/api/proxy-anpi', partialFake<typeof GET, Handler>(GET))
  .post('/api/proxy-anpi', partialFake<typeof POST, Handler>(POST));

const report = (seed: number, at: number, note: string) => {
  const wallet = testWallet(seed);

  const fields: ProxyAnpiFields = {
    address: wallet.address,
    at,
    name: NAME,
    note,
    relation: 'FRIEND',
    status: 'SAFE',
  };

  return app.request('/api/proxy-anpi', {
    body: JSON.stringify(signedMessage(wallet, proxyAnpiMessage(fields))),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
};

const lookup = async () => {
  const response = await app.request(`/api/proxy-anpi?name=${encodeURIComponent(NAME)}`);

  return v.parse(v.array(v.object({ note: v.string() })), await response.json());
};

beforeEach(() => {
  stores.clear();
  vi.useFakeTimers({ now: now * 1000, toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

// Anyone can sign a report with a fresh key, so a name can hold more reports than one KV page lists.
// The report a family member just filed has to come back whichever address it sorts at.
test("a name's newest report is returned even when older reports from other signers fill the first KV page", async () => {
  const seeds = Array.from({ length: 60 }, (_, i) => i + 10);

  await Promise.all(seeds.map((seed, i) => report(seed, now - 3600 - i, `flood ${i}`)));

  // The address that lists last, so a scan of the first page alone never sees it. Each key is derived once: inside
  // the comparison the sort derived two keys every time it compared.
  const lastSeed = seeds
    .map((seed) => ({ address: testWallet(seed).address, seed }))
    .toSorted((a, b) => (a.address < b.address ? -1 : 1))
    .at(-1)?.seed;

  expect((await report(lastSeed ?? 10, now, 'mother found at shelter')).status).toBe(200);
  const found = await lookup();

  expect(found[0]?.note).toBe('mother found at shelter');
}, 30_000);

test('a stored report expires after 90 days', async () => {
  await report(10, now, 'at the shelter');

  const [store] = [...stores.values()];

  expect([...store!.values()].map((entry) => entry.ttl)).toEqual([90 * 86_400]);
});
