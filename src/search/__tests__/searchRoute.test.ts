import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { campaign } from '../../../db/schema.ts';
import { GET } from '../../../routes/api/search.ts';
import { fakeCaches, fakeLedger, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { searchAnswer } from '../search.ts';

const box = testWallet(1).address;
const shop = testWallet(2).address;
const donor = testWallet(3).address;
const organizerSite = testWallet(4).address;

// SAFETY: every test sets the holder in beforeEach before the route runs.
const { ledger } = vi.hoisted(() => ({ ledger: { current: undefined as RpcClient | undefined } }));

vi.mock('../../xrpl/serverClient.ts', () => ({ serverClient: () => ledger.current }));

// The domain check has its own tests (src/xrpl/__tests__/domain.test.ts); here only its verdict matters.
vi.mock('../../xrpl/domainCheck.ts', () => ({
  checkDomain: async ({ account }: { account: string }) =>
    account === organizerSite ? { domain: 'example.org', status: 'verified' } : { status: 'none' },
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: { XRPL_NETWORK: 'xrpl:testnet' } }));

// SAFETY: the route reads only the request and answers with plain data.
const app = new Hono().get('/api/search', partialFake<typeof GET, Handler>(GET));

const search = async (q: string) => {
  const response = await app.request(`http://test/api/search?q=${encodeURIComponent(q)}`);

  return v.parse(searchAnswer, await response.json());
};

beforeEach(async () => {
  clearTables('campaign');
  await seedUser('owner');

  vi.stubGlobal('caches', fakeCaches().caches);

  ledger.current = fakeLedger({
    account_objects: ({ account }) => ({
      account_objects:
        account === shop
          ? [
              {
                CredentialType: CREDENTIALS.SHOP,
                Flags: 0x00_01_00_00,
                Issuer: box,
                Subject: shop,
              },
            ]
          : [],
    }),
  }).client;

  await db.insert(campaign).values({
    account: box,
    id: 'kumamoto',
    kind: 'RELIEF',
    ownerId: 'owner',
    place: '阿蘇市',
    prefecture: '熊本県',
    title: '炊き出し支援',
  });
});

test('a place name finds its prefecture and the boxes there', async () => {
  const { results } = await search('熊本');

  expect(results.map(({ kind }) => kind)).toEqual(['area', 'box']);
  expect(results[0]).toEqual({ kind: 'area', prefecture: '熊本県' });
  expect(results[1]).toMatchObject({ id: 'kumamoto', title: '炊き出し支援' });
});

test('a box is found by its title, its place and its address', async () => {
  for (const q of ['炊き出し', '阿蘇', box]) {
    expect((await search(q)).results, q).toEqual([
      expect.objectContaining({ id: 'kumamoto', kind: 'box' }),
    ]);
  }
});

test("a donor's address finds nothing: people are never search results", async () => {
  expect((await search(donor)).results).toEqual([]);
});

test('a shop a box vouched for, and an account its own website names, show as verified', async () => {
  expect((await search(shop)).results).toEqual([
    {
      address: shop,
      domain: null,
      kind: 'account',
      vouchedBy: [{ id: 'kumamoto', title: '炊き出し支援' }],
    },
  ]);
  expect((await search(organizerSite)).results).toEqual([
    { address: organizerSite, domain: 'example.org', kind: 'account', vouchedBy: [] },
  ]);
});

test('a direct destination is found by name and by address, with the Archive tag', async () => {
  const archive = {
    address: 'rw2ciyaNshpHe7bCHo4bRWq6pqqynnWKQg',
    category: 'donation',
    country: 'US',
    kind: 'listed',
    name: 'Internet Archive',
    source: 'https://archive.org/donate/cryptocurrency',
    tag: 2_062_577_769,
  };

  expect((await search('internet archive')).results).toEqual([archive]);
  expect((await search(archive.address)).results).toEqual([archive]);
});

test('answers carry a one-minute public cache header', async () => {
  const response = await app.request('http://test/api/search?q=%E7%86%8A%E6%9C%AC');

  expect(response.headers.get('cache-control')).toBe('public, max-age=60');
});
