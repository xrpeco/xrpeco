import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import { campaign, campaignLedger, ledgerFlow, rlusdFlow } from '../../../db/schema.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { flowRows } from '../flows.ts';
import { indexAll } from '../indexer.ts';

const box = testWallet(40).address;
const donor = testWallet(41).address;

type Params = { marker?: unknown };
type Node = { accountTx: Array<Params>; client: RpcClient };

// The indexer reads the ledger only through historyClients; each test sets the nodes it answers from.
// SAFETY: every test sets the holder in its body before indexAll runs.
const { lastNetwork, nodes } = vi.hoisted(() => ({
  lastNetwork: { current: '' },
  nodes: { current: [] as Array<RpcClient> },
}));

vi.mock('../../xrpl/serverClient.ts', () => ({
  historyClients: (network: string) => {
    lastNetwork.current = network;

    return nodes.current;
  },
}));
vi.mock('void/db', () => import('../../test/voidDb.ts'));
vi.mock('void/env', () => ({ env: { XRPL_NETWORK: 'xrpl:testnet' } }));
// Pushes to open pages over the live socket; nothing listens in a test.
vi.mock('../../fate/server.ts', () => ({
  live: { connection: () => ({ invalidate: () => {} }), update: () => {} },
}));

// API v1 shape, as Clio and rippled answer account_tx without api_version.
const payment = (hash: string, ledger: number) => ({
  meta: { delivered_amount: '2000000', TransactionResult: 'tesSUCCESS' },
  tx: {
    Account: donor,
    date: 817_000_000 + ledger,
    Destination: box,
    hash,
    ledger_index: ledger,
    TransactionType: 'Payment',
  },
  validated: true,
});

// A node at validated ledger `head` whose account_tx answers two pages joined by a marker; `down` fails account_info.
const node = (head: number, down = false): Node => {
  const accountTx: Array<Params> = [];

  // SAFETY: the indexer calls only `request` with account_info, ledger_entry (FeeSettings) and account_tx.
  const client = partialFake<
    { request: (method: string, params?: Params) => Promise<object> },
    RpcClient
  >({
    request: async (method, params = {}) => {
      if (method === 'account_info') {
        if (down) {
          throw new ClientError({ message: 'Too much load', reason: 'rippled_error' });
        }

        return {
          account_data: { Balance: '4000000', OwnerCount: 0, PreviousTxnID: 'LAST' },
          ledger_index: head,
        };
      }

      if (method === 'ledger_entry') {
        return { node: { ReserveBaseDrops: '1000000', ReserveIncrementDrops: '200000' } };
      }

      accountTx.push(params);

      return params.marker === undefined
        ? { marker: 'page-2', transactions: [payment('H1', head - 2)] }
        : { ledger_index_max: head, transactions: [payment('H2', head - 1)] };
    },
  });

  return { accountTx, client };
};

const flowHashes = async () =>
  (await db.select({ hash: ledgerFlow.hash }).from(ledgerFlow)).map((row) => row.hash).sort();

beforeEach(async () => {
  clearTables('ledger_flow', 'rlusd_flow', 'campaign_ledger', 'campaign');
  await seedUser('organizer');
  await db.insert(campaign).values({
    account: box,
    condition: 'C',
    // Before the ledger dates of the payments, so they count as gifts.
    createdAt: new Date('2025-01-01T00:00:00Z'),
    fulfillment: 'F',
    id: 'c1',
    kind: 'SONAE',
    ownerId: 'organizer',
    title: 'box',
  });
});

test('a box never read gets a row for each payment it received and a summed total', async () => {
  nodes.current = [node(1000).client];

  await indexAll();

  expect(await flowHashes()).toEqual(['H1', 'H2']);
  expect(await db.select().from(campaignLedger)).toMatchObject([
    { gifts: 2, indexedLedger: 1000, lastTx: 'LAST', receivedDrops: 4_000_000 },
  ]);
});

test('after a network reset the rows of the old ledgers are deleted and the box is read again from the start', async () => {
  await db.insert(ledgerFlow).values(flowRows('c1', box, [payment('OLD', 400_000)]));
  await db
    .insert(campaignLedger)
    .values({ checkedAt: 0, id: 'c1', indexedLedger: 500_000, lastTx: 'OLD' });
  const fresh = node(1000);
  nodes.current = [fresh.client];

  await indexAll();

  expect(await flowHashes()).toEqual(['H1', 'H2']);
  expect(fresh.accountTx[0]).toMatchObject({ ledger_index_min: -1 });
});

test('when the first node fails, every page is read from the node that answered', async () => {
  const failing = node(1000, true);
  const answering = node(1000);
  nodes.current = [failing.client, answering.client];

  await indexAll();

  expect(failing.accountTx).toEqual([]);
  expect(answering.accountTx.map((params) => params.marker)).toEqual([undefined, 'page-2']);
  expect(await flowHashes()).toEqual(['H1', 'H2']);
});

test('when an indexed box disappears on a reset, RLUSD totals are cleared alongside XRP totals', async () => {
  await db.insert(rlusdFlow).values({
    campaignId: 'c1',
    closedAt: 1000,
    counterparty: donor,
    direction: 'in',
    hash: 'R1',
    id: 'c1:R1:rlusd',
    ledger: 500,
    micro: 5_000_000,
  });
  await db.insert(campaignLedger).values({
    checkedAt: 0,
    id: 'c1',
    indexedLedger: 500,
    lastTx: 'R1',
    rlusdGifts: 1,
    rlusdMicro: 5_000_000,
  });
  nodes.current = [
    partialFake<Pick<RpcClient, 'request'>, RpcClient>({
      request: async () => {
        throw new ClientError({ message: 'actNotFound', reason: 'rippled_error' });
      },
    }),
  ];

  await indexAll('xrpl:mainnet');

  expect(lastNetwork.current).toBe('xrpl:mainnet');
  expect(await db.select().from(rlusdFlow)).toEqual([]);
  expect(await db.select().from(campaignLedger)).toMatchObject([
    { gifts: 0, indexedLedger: 0, receivedDrops: 0, rlusdGifts: 0, rlusdMicro: 0 },
  ]);
});
