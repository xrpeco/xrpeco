import { expect, test } from 'vite-plus/test';
import { testWallet } from '../../test/fakes.ts';
import basketInner from '../../xrpl/__tests__/fixtures/basket-inner-payment.json';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { toFlows, type AccountTxEntry, type Flow } from '../../xrpl/ledger.ts';
import {
  checkIndex,
  flowRows,
  idleSaveDue,
  indexCursor,
  indexedAfter,
  readDue,
  rlusdRows,
  rowFlow,
  rowRlusdFlow,
  summarize,
  summarizeRlusd,
} from '../flows.ts';

const box = testWallet(1).address;
const donor = testWallet(2).address;
const shop = testWallet(3).address;

// API v1 shape, as Clio and rippled answer JSON-RPC without api_version.
const payment = (hash: string, from: string, to: string, drops: string, ledger: number) =>
  ({
    meta: { delivered_amount: drops, TransactionResult: 'tesSUCCESS' },
    tx: {
      Account: from,
      date: 817_000_000 + ledger,
      Destination: to,
      hash,
      ledger_index: ledger,
      TransactionType: 'Payment',
    },
    validated: true,
  }) satisfies AccountTxEntry;

const flow = (hash: string, ledger: number, drops = 1n, direction: Flow['direction'] = 'in') => ({
  closedAt: ledger * 1000,
  counterparty: donor,
  direction,
  drops,
  hash,
  ledger,
  message: null,
});

test('rows carry the ledger index and round-trip to the same flows', () => {
  const entries = [
    payment('H1', donor, box, '2000000', 10),
    payment('H2', box, shop, '500000', 11),
  ];

  const rows = flowRows('c1', box, entries);

  expect(rows.map((row) => [row.id, row.ledger, row.direction, row.drops])).toEqual([
    ['c1:H1', 10, 'in', 2_000_000],
    ['c1:H2', 11, 'out', 500_000],
  ]);
  expect(rows.map(rowFlow)).toEqual(toFlows(box, entries));
});

test('summary counts gifts since the opening only, and every payout', () => {
  const flows = [
    flow('A', 5, 9n), // before the box opened
    flow('B', 20, 1n),
    flow('C', 30, 2n),
    flow('E', 35, 9n),
    flow('D', 40, 3n, 'out'),
  ];

  expect(summarize(10_000, flows)).toEqual({
    averageDrops: 4,
    donors: 1,
    gifts: 3,
    lastGiftAt: 35_000,
    medianDrops: 2,
    paidOutDrops: 3,
    receivedDrops: 12,
  });
});

test('a last page moves the index to the ledger the server searched up to', () => {
  expect(indexedAfter(100, { ledger_index_max: 500, transactions: [] })).toEqual({
    done: true,
    indexed: 500,
  });
});

test('a page with more to come stops before its last ledger, which may be cut', () => {
  expect(
    indexedAfter(100, {
      ledger_index_max: 500,
      marker: { ledger: 300, seq: 2 },
      transactions: [payment('H1', donor, box, '1', 200), payment('H2', donor, box, '1', 300)],
    }),
  ).toEqual({ done: false, indexed: 299 });
});

test('indexCursor: a first read starts at the oldest ledger, a later one right after the index', () => {
  expect(indexCursor(null, 500)).toEqual({ indexed: 0, ledgerMin: -1, reset: false });
  expect(indexCursor(400, 500)).toEqual({ indexed: 400, ledgerMin: 401, reset: false });
});

test('indexCursor: a lagging node keeps the index; only a network reset starts over', () => {
  expect(indexCursor(22_600_000, 22_599_000)).toEqual({
    indexed: 22_600_000,
    ledgerMin: 22_600_001,
    reset: false,
  });
  expect(indexCursor(22_600_000, 31_000)).toEqual({ indexed: 0, ledgerMin: -1, reset: true });
});

test('the check compares only ledgers both sides cover and lists what the index has not reached', () => {
  const server = [flow('S3', 30), flow('S2', 20), flow('S1', 10)];
  const ledger = [flow('N', 50), flow('S3', 30), flow('S2', 20)];

  expect(checkIndex({ complete: true, from: 15, indexed: 40, ledger, server })).toEqual({
    ahead: [flow('N', 50)],
    checked: 2,
    missing: [],
    unknown: [],
  });
});

test('the check reports rows that differ from the ledger', () => {
  const server = [flow('S2', 20, 5n), flow('X', 15)];
  const ledger = [flow('S2', 20, 6n), flow('S1', 10)];

  expect(checkIndex({ complete: true, from: 0, indexed: 40, ledger, server })).toEqual({
    ahead: [],
    checked: 2,
    missing: ['S2:in:6', 'S1:in:1'],
    unknown: ['S2:in:5', 'X:in:1'],
  });
});

test('with older server rows not loaded, the oldest loaded ledger is left out of the check', () => {
  const server = [flow('S3', 30), flow('S2', 20)];
  const ledger = [flow('S3', 30), flow('S2', 20), flow('S1', 10)];

  expect(checkIndex({ complete: false, from: 0, indexed: 40, ledger, server }).checked).toBe(1);
});

test('idleSaveDue: idle boxes are rewritten every 10 minutes unless the queue must rotate', () => {
  const now = 1_000_000_000;

  expect(idleSaveDue(null, now, false)).toBe(true);
  expect(idleSaveDue(now - 60_000, now, false)).toBe(false);
  expect(idleSaveDue(now - 600_000, now, false)).toBe(true);
  expect(idleSaveDue(now - 60_000, now, true)).toBe(true);
});

test('readDue: a box quiet for an hour costs one read per 10 minutes; a recent change, a first read or catching up, every tick', () => {
  const now = 1_000_000_000;

  const quiet = {
    changedAt: now - 2 * 3_600_000,
    checkedAt: now - 60_000,
    indexedLedger: 100,
    lastTx: 'A',
  };

  expect(readDue(quiet, now)).toBe(false);
  expect(readDue({ ...quiet, checkedAt: now - 600_000 }, now)).toBe(true);
  expect(readDue({ ...quiet, changedAt: null }, now)).toBe(false);
  expect(readDue({ ...quiet, changedAt: now - 30 * 60_000 }, now)).toBe(true);
  // Unfunded: nothing to catch up, so only the 10-minute recheck makes it due.
  expect(readDue({ ...quiet, indexedLedger: 0, lastTx: null }, now)).toBe(false);
  expect(readDue({ ...quiet, indexedLedger: 0, lastTx: null, checkedAt: now - 600_000 }, now)).toBe(
    true,
  );
  // Mid-catch-up: indexed but no newest transaction yet.
  expect(readDue({ ...quiet, lastTx: null }, now)).toBe(true);
  expect(readDue({ ...quiet, checkedAt: null }, now)).toBe(true);
});

const gift = (
  hash: string,
  before: string,
  after: string,
  ledger: number | undefined,
): AccountTxEntry => ({
  hash,
  ledger_index: ledger,
  meta: {
    AffectedNodes: [
      {
        ModifiedNode: {
          FinalFields: {
            Balance: {
              currency: RLUSD_CURRENCY,
              issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji',
              value: after,
            },
            HighLimit: { currency: RLUSD_CURRENCY, issuer: box, value: '100000' },
            LowLimit: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '0' },
          },
          LedgerEntryType: 'RippleState',
          PreviousFields: { Balance: { value: before } },
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: { Account: donor, Destination: box, TransactionType: 'Payment', date: 800_000_000 },
  validated: true,
});

test('RLUSD rows keep their own id and the millionths, and a flow with no ledger index is left to the browser', () => {
  const rows = rlusdRows('c1', box, RLUSD_TESTNET_ISSUER, [
    gift('AA', '0', '-2.5', 10),
    gift('BB', '-2.5', '-3', undefined),
  ]);

  expect(rows).toMatchObject([
    { campaignId: 'c1', direction: 'in', id: 'c1:AA:rlusd', ledger: 10, micro: 2_500_000 },
  ]);
});

const flowRow = (closedAt: number | null, direction: 'in' | 'out', micro: number) => ({
  closedAt,
  direction,
  micro,
});

test('the card counts RLUSD gifts closed after the box opened, and never payouts', () => {
  expect(
    summarizeRlusd(1000, [
      flowRow(999, 'in', 5),
      flowRow(1000, 'in', 7),
      flowRow(2000, 'in', 3),
      flowRow(null, 'in', 100),
      flowRow(2000, 'out', 50),
    ]),
  ).toEqual({ rlusdGifts: 2, rlusdMicro: 10 });
});

test('a stored RLUSD row reads back as the same flow, millionths as a bigint', () => {
  expect(
    rowRlusdFlow({
      closedAt: 5,
      counterparty: donor,
      direction: 'in',
      hash: 'AA',
      ledger: 10,
      message: null,
      micro: 2_500_000,
    }),
  ).toEqual({
    closedAt: 5,
    counterparty: donor,
    direction: 'in',
    hash: 'AA',
    ledger: 10,
    message: null,
    micro: 2_500_000n,
  });
});

test('a basket gift (inner payment of a Batch, tfInnerBatchTxn) counts once for the box, with its sender and memo', () => {
  // testnet account_tx of tokyo-kodomo: the inner Payment is its own entry; the outer Batch is not listed.
  const rows = flowRows('kodomo', 'r9fdQavSzwFaBxqeEDsXEYfo3yX9WcrvQD', [
    basketInner as AccountTxEntry,
  ]);

  expect(
    rows.map(({ counterparty, drops, id, message }) => ({ counterparty, drops, id, message })),
  ).toEqual([
    {
      counterparty: 'rp4NkZ6g4zTGARDtvkF1JGyRqymkPc7jtV',
      drops: 500_000,
      id: 'kodomo:EB64106F2086A2307F5CCC7C5F56A029F541AE40FD110AC65CE83C0FF3EB5D24',
      message: '動作確認',
    },
  ]);
});
