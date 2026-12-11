import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { campaign, ledgerFlow, rlusdFlow } from '../../../db/schema.ts';
import { GET } from '../../../routes/api/hanko-nft.ts';
import { GET as goshuinRedirect } from '../../../routes/goshuin.ts';
import { fakeLedger, hash, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const mockEnv = vi.hoisted(() => ({
  AUTH_ORIGINS: undefined as string | undefined,
  XRPL_NETWORK: 'xrpl:testnet',
}));

vi.mock('void/env', () => ({ env: mockEnv }));

const ledger = {
  current: fakeLedger({
    account_tx: () => ({ transactions: [] }),
  }).client,
};

vi.mock('../../xrpl/serverClient.ts', () => ({
  historyClient: () => ledger.current,
}));

// SAFETY: the route reads only the request URL/query and answers with plain metadata JSON or SVG.
const app = new Hono().get('/api/hanko-nft', partialFake<typeof GET, Handler>(GET));

const donor = testWallet(1).address;
const otherDonor = testWallet(2).address;
const boxOneAccount = testWallet(3).address;
const sonaeAccount = testWallet(4).address;

const OPENED_AT = 1_700_000_000_000;
const AFTER_OPEN = new Date(OPENED_AT + 10_000).toISOString();
const BEFORE_OPEN = new Date(OPENED_AT - 10_000).toISOString();

const metadataSchema = v.object({
  attributes: v.array(
    v.object({
      trait_type: v.string(),
      value: v.union([v.number(), v.string()]),
    }),
  ),
  image: v.string(),
  name: v.string(),
});

const fetchMetadata = async (query: string) => {
  const res = await app.request(`http://test/api/hanko-nft?${query}`);

  expect(res.status).toBe(200);

  return {
    cacheControl: res.headers.get('cache-control'),
    metadata: v.parse(metadataSchema, await res.json()),
  };
};

const trait = (
  metadata: v.InferOutput<typeof metadataSchema>,
  name: string,
): number | string | undefined =>
  metadata.attributes.find((item) => item.trait_type === name)?.value;

beforeEach(async () => {
  clearTables('rlusd_flow', 'ledger_flow', 'campaign');
  await seedUser('organizer');

  await db.insert(campaign).values([
    {
      account: boxOneAccount,
      createdAt: new Date(OPENED_AT),
      id: 'box-1',
      kind: 'RELIEF',
      ownerId: 'organizer',
      title: '能登 募金箱',
    },
    {
      account: sonaeAccount,
      condition: 'A0258020' + '00'.repeat(32) + '810120',
      createdAt: new Date(OPENED_AT),
      fulfillment: 'A0228020' + '00'.repeat(32),
      id: 'sonae-1',
      kind: 'SONAE',
      ownerId: 'organizer',
      prefecture: '熊本県',
      title: '熊本 備え募金',
    },
  ]);

  ledger.current = fakeLedger({
    account_tx: () => ({ transactions: [] }),
  }).client;
});

afterEach(() => {
  mockEnv.AUTH_ORIGINS = undefined;
});

test('recomputes per-stamp XRP and RLUSD totals from the ledger and ignores inflated query values', async () => {
  ledger.current = fakeLedger({
    account_tx: () => ({
      transactions: [
        {
          close_time_iso: AFTER_OPEN,
          hash: hash(1),
          meta: { delivered_amount: '2000000', TransactionResult: 'tesSUCCESS' },
          tx_json: { Account: donor, Destination: boxOneAccount, TransactionType: 'Payment' },
          validated: true,
        },
        {
          close_time_iso: AFTER_OPEN,
          hash: hash(2),
          meta: {
            AffectedNodes: [
              {
                ModifiedNode: {
                  FinalFields: {
                    Balance: {
                      currency: RLUSD_CURRENCY,
                      issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji',
                      value: '-12.5',
                    },
                    HighLimit: { currency: RLUSD_CURRENCY, issuer: boxOneAccount, value: '100000' },
                    LowLimit: {
                      currency: RLUSD_CURRENCY,
                      issuer: RLUSD_TESTNET_ISSUER,
                      value: '0',
                    },
                  },
                  LedgerEntryType: 'RippleState',
                  PreviousFields: { Balance: { value: '0' } },
                },
              },
            ],
            delivered_amount: {
              currency: RLUSD_CURRENCY,
              issuer: RLUSD_TESTNET_ISSUER,
              value: '12.5',
            },
            TransactionResult: 'tesSUCCESS',
          },
          tx_json: { Account: donor, Destination: boxOneAccount, TransactionType: 'Payment' },
          validated: true,
        },
        // Pre-open payment: ignored.
        {
          close_time_iso: BEFORE_OPEN,
          hash: hash(3),
          meta: { delivered_amount: '50000000', TransactionResult: 'tesSUCCESS' },
          tx_json: { Account: donor, Destination: boxOneAccount, TransactionType: 'Payment' },
          validated: true,
        },
      ],
    }),
  }).client;

  const { cacheControl, metadata } = await fetchMetadata(
    `address=${donor}&box=box-1&c=999&d=99999999999&u=888888888&r=1&s=fake.999.999----1`,
  );

  expect(cacheControl).toBe('public, max-age=300, stale-while-revalidate=3600');
  expect(metadata.name).toBe('xrpeco 御朱印 · 能登 募金箱');
  expect(trait(metadata, 'Arrived Gifts')).toBe(2);
  expect(trait(metadata, 'Arrived XRP')).toBe('2');
  expect(trait(metadata, 'Arrived RLUSD')).toBe('12.5');
  expect(trait(metadata, 'Report Verified')).toBe('No');
});

test('recomputes SONAE escrow held/released/returned states from the ledger', async () => {
  ledger.current = fakeLedger({
    account_tx: () => ({
      transactions: [
        {
          close_time_iso: AFTER_OPEN,
          hash: hash(10),
          meta: {
            AffectedNodes: [
              {
                CreatedNode: {
                  LedgerEntryType: 'Escrow',
                  NewFields: { Account: donor, Amount: '5000000', Destination: sonaeAccount },
                },
              },
            ],
            TransactionResult: 'tesSUCCESS',
          },
          tx_json: {
            Account: donor,
            Destination: sonaeAccount,
            Sequence: 11,
            TransactionType: 'EscrowCreate',
          },
          validated: true,
        },
        {
          close_time_iso: AFTER_OPEN,
          hash: hash(11),
          meta: {
            AffectedNodes: [
              {
                DeletedNode: {
                  FinalFields: { Account: donor, Amount: '5000000', Destination: sonaeAccount },
                  LedgerEntryType: 'Escrow',
                },
              },
            ],
            TransactionResult: 'tesSUCCESS',
          },
          tx_json: {
            Account: sonaeAccount,
            OfferSequence: 11,
            Owner: donor,
            TransactionType: 'EscrowFinish',
          },
          validated: true,
        },
        {
          close_time_iso: AFTER_OPEN,
          hash: hash(12),
          meta: {
            AffectedNodes: [
              {
                CreatedNode: {
                  LedgerEntryType: 'Escrow',
                  NewFields: { Account: donor, Amount: '3000000', Destination: sonaeAccount },
                },
              },
            ],
            TransactionResult: 'tesSUCCESS',
          },
          tx_json: {
            Account: donor,
            Destination: sonaeAccount,
            Sequence: 12,
            TransactionType: 'EscrowCreate',
          },
          validated: true,
        },
        {
          close_time_iso: AFTER_OPEN,
          hash: hash(13),
          meta: {
            AffectedNodes: [
              {
                CreatedNode: {
                  LedgerEntryType: 'Escrow',
                  NewFields: { Account: donor, Amount: '4000000', Destination: sonaeAccount },
                },
              },
            ],
            TransactionResult: 'tesSUCCESS',
          },
          tx_json: {
            Account: donor,
            Destination: sonaeAccount,
            Sequence: 13,
            TransactionType: 'EscrowCreate',
          },
          validated: true,
        },
        {
          close_time_iso: AFTER_OPEN,
          hash: hash(14),
          meta: {
            AffectedNodes: [
              {
                DeletedNode: {
                  FinalFields: { Account: donor, Amount: '4000000', Destination: sonaeAccount },
                  LedgerEntryType: 'Escrow',
                },
              },
            ],
            TransactionResult: 'tesSUCCESS',
          },
          tx_json: {
            Account: donor,
            OfferSequence: 13,
            Owner: donor,
            TransactionType: 'EscrowCancel',
          },
          validated: true,
        },
      ],
    }),
  }).client;

  const { metadata } = await fetchMetadata(`address=${donor}&box=sonae-1&s=inflated`);

  expect(trait(metadata, 'Held Pledges')).toBe(1);
  expect(trait(metadata, 'Held XRP')).toBe('3');
  expect(trait(metadata, 'Released Pledges')).toBe(1);
  expect(trait(metadata, 'Released XRP')).toBe('5');
  expect(trait(metadata, 'Returned Pledges')).toBe(1);
  expect(trait(metadata, 'Returned XRP')).toBe('4');
});

test('falls back to D1 ledger_flow and rlusd_flow when the ledger RPC fails and still ignores inflated query params', async () => {
  ledger.current = fakeLedger({
    account_tx: () => {
      throw new Error('rpc unreachable');
    },
  }).client;

  await db.insert(ledgerFlow).values([
    {
      campaignId: 'box-1',
      closedAt: OPENED_AT,
      counterparty: donor,
      direction: 'in',
      drops: 2_000_000,
      hash: hash(1),
      id: `box-1:${hash(1)}`,
      ledger: 1,
    },
    {
      campaignId: 'box-1',
      closedAt: OPENED_AT - 1,
      counterparty: donor,
      direction: 'in',
      drops: 50_000_000,
      hash: hash(2),
      id: `box-1:${hash(2)}`,
      ledger: 2,
    },
    {
      campaignId: 'box-1',
      closedAt: OPENED_AT + 1000,
      counterparty: otherDonor,
      direction: 'in',
      drops: 9_000_000,
      hash: hash(3),
      id: `box-1:${hash(3)}`,
      ledger: 3,
    },
  ]);

  await db.insert(rlusdFlow).values([
    {
      campaignId: 'box-1',
      closedAt: OPENED_AT + 2000,
      counterparty: donor,
      direction: 'in',
      hash: hash(4),
      id: `box-1:${hash(4)}:rlusd`,
      ledger: 4,
      micro: 4_500_000,
    },
  ]);

  const { cacheControl, metadata } = await fetchMetadata(
    `address=${donor}&box=box-1&c=999&d=777000000&u=999000000&r=1`,
  );

  expect(cacheControl).toBe('no-store');
  expect(trait(metadata, 'Arrived Gifts')).toBe(2);
  expect(trait(metadata, 'Arrived XRP')).toBe('2');
  expect(trait(metadata, 'Arrived RLUSD')).toBe('4.5');
});

test.each([
  ['no box', '', 400],
  ['a box that does not exist', '&box=no-such-box', 404],
])('answers %s with its status', async (_label, query, status) => {
  expect((await app.request(`http://test/api/hanko-nft?address=${donor}${query}`)).status).toBe(
    status,
  );
});

test('format=svg renders a per-stamp SVG image', async () => {
  const res = await app.request(`http://test/api/hanko-nft?address=${donor}&box=box-1&format=svg`);

  expect(res.status).toBe(200);
  expect(res.headers.get('content-type')).toContain('image/svg+xml');
  const svg = await res.text();
  expect(svg).toContain('<svg');
  expect(svg).toContain('能登 募金箱');
});

test.each([
  ['https://xrp.eco,http://localhost:5174', 'https://xrp.eco/'],
  [undefined, 'http://test/'],
])('with AUTH_ORIGINS %s the metadata names %s', async (authOrigins, origin) => {
  mockEnv.AUTH_ORIGINS = authOrigins;

  const { metadata } = await fetchMetadata(`address=${donor}&box=box-1`);

  expect(metadata.image.startsWith(origin)).toBe(true);
});

test('legacy /goshuin links permanently redirect to /hanko keeping their query string', async () => {
  const redirectApp = new Hono().get(
    '/goshuin',
    partialFake<typeof goshuinRedirect, Handler>(goshuinRedirect),
  );
  const res = await redirectApp.request(`/goshuin?address=${donor}`);

  expect(res.status).toBe(301);
  expect(res.headers.get('location')).toBe(`/hanko?address=${donor}`);
});
