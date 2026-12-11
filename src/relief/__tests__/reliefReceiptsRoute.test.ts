import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { GET } from '../../../routes/api/relief-receipts.ts';
import { partialFake } from '../../test/fakes.ts';

const { readReceiptBook } = vi.hoisted(() => ({
  readReceiptBook: vi.fn<typeof import('../receipts.ts').readReceiptBook>(),
}));

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ({}) }));
vi.mock('../receipts.ts', () => ({ readReceiptBook }));

const app = new Hono().get('/api/relief-receipts', partialFake<typeof GET, Handler>(GET));

const HASH_A = 'A'.repeat(64);
const HASH_B = 'B'.repeat(64);
const TOKEN_A = '0'.repeat(63) + '1';
const TOKEN_B = '0'.repeat(63) + '2';

beforeEach(() => {
  readReceiptBook.mockReset();
  readReceiptBook.mockResolvedValue([
    {
      donorId: 'national',
      escrow: HASH_A,
      fund: 'rNational',
      history: [],
      settleHash: '',
      state: 'locked',
      tokenId: TOKEN_A,
      uri: 'https://xrp.eco/r/a',
    },
    {
      donorId: 'metro',
      escrow: HASH_B,
      fund: 'rMetro',
      history: [],
      settleHash: HASH_B,
      state: 'claimed',
      tokenId: TOKEN_B,
      uri: 'https://xrp.eco/r/b',
    },
  ]);
});

test('relief-receipts returns all receipts with explorer links and filters by escrow hash', async () => {
  const all = await app.request('/api/relief-receipts');

  expect(all.status).toBe(200);
  expect(all.headers.get('cache-control')).toBe('public, max-age=15');
  const allBody = (await all.json()) as { receipts: Array<{ escrow: string; explorer: string }> };
  expect(allBody.receipts).toHaveLength(2);
  expect(allBody.receipts[0]?.explorer).toContain(TOKEN_A);

  const filtered = await app.request(`/api/relief-receipts?escrow=${HASH_B}`);
  expect(filtered.status).toBe(200);
  const filteredBody = (await filtered.json()) as { receipts: Array<{ escrow: string }> };
  expect(filteredBody.receipts.map((r) => r.escrow)).toEqual([HASH_B]);
});

test('relief-receipts rejects a malformed escrow query hash with 400', async () => {
  const res = await app.request('/api/relief-receipts?escrow=not-a-hash');

  expect(res.status).toBe(400);
  expect(readReceiptBook).not.toHaveBeenCalled();
});
