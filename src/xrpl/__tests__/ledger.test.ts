import { expect, test } from 'vite-plus/test';
import { flow, paymentEntry, testWallet } from '../../test/fakes.ts';
import {
  type AccountTxEntry,
  balanceHistory,
  messageMemo,
  moneyTrail,
  paymentFlow,
  toFlows,
} from '../ledger.ts';

const box = testWallet(4).address;
const donor = testWallet(5).address;
const shop = testWallet(6).address;
const shelter = testWallet(3).address;
const closed = '2026-11-20T13:25:00Z';

test('keeps successful XRP payments and decodes messages', () => {
  const flows = toFlows(box, [
    paymentEntry({
      amount: '2000000',
      from: donor,
      hash: 'A1',
      memos: [messageMemo('がんばれ')],
      to: box,
    }),
    paymentEntry({ amount: '1000000', from: donor, hash: 'A2', to: box }),
    paymentEntry({ amount: '500000', from: box, hash: 'A3', to: shop }),
    paymentEntry({
      amount: '9000000',
      from: donor,
      hash: 'A4',
      result: 'tecUNFUNDED_PAYMENT',
      to: box,
    }),
    paymentEntry({
      amount: { currency: 'USD', issuer: shop, value: '5' },
      from: donor,
      hash: 'A5',
      to: box,
    }),
  ]);

  const closedAt = Date.parse(closed);

  expect(flows).toEqual([
    {
      closedAt,
      counterparty: donor,
      direction: 'in',
      drops: 2_000_000n,
      hash: 'A1',
      message: 'がんばれ',
    },
    {
      closedAt,
      counterparty: donor,
      direction: 'in',
      drops: 1_000_000n,
      hash: 'A2',
      message: null,
    },
    { closedAt, counterparty: shop, direction: 'out', drops: 500_000n, hash: 'A3', message: null },
  ]);
});

// A payment that also created `created` on the ledger, as account_tx shows it.
const creating = (from: string, to: string, created: string, hash: string): AccountTxEntry => ({
  ...paymentEntry({ amount: '10000000', from, hash, to }),
  meta: {
    AffectedNodes: [
      { CreatedNode: { LedgerEntryType: 'AccountRoot', NewFields: { Account: created } } },
    ],
    delivered_amount: '10000000',
    TransactionResult: 'tesSUCCESS',
  },
});

test('the payment that opens the account is skipped unless it carries a gift memo', () => {
  const gift = paymentEntry({ amount: '2000000', from: donor, hash: 'GIFT', to: box });
  const openingGift: AccountTxEntry = {
    ...creating(donor, box, box, 'OPEN_GIFT'),
    tx_json: {
      ...(creating(donor, box, box, 'OPEN_GIFT').tx_json as NonNullable<AccountTxEntry['tx_json']>),
      Memos: [
        {
          Memo: {
            MemoData: Buffer.from(JSON.stringify({ v: 1 }))
              .toString('hex')
              .toUpperCase(),
            MemoType: Buffer.from('xrp.eco/gift/v1').toString('hex').toUpperCase(),
          },
        },
      ],
    },
  };

  expect(
    toFlows(box, [creating(shop, box, box, 'OPEN'), openingGift, gift]).map(({ hash }) => hash),
  ).toEqual(['OPEN_GIFT', 'GIFT']);
  // Funding someone else's new account is still a payout from this one.
  expect(toFlows(box, [creating(box, donor, donor, 'PAY')]).map(({ hash }) => hash)).toEqual([
    'PAY',
  ]);
});

test('a wallet’s own history lists the payment that activated it', () => {
  // The faucet payment that opened a new wallet may be its only transaction; /wallet must not say there are none.
  expect(
    toFlows(donor, [creating(shop, donor, donor, 'FAUCET')], { keepActivation: true }),
  ).toMatchObject([{ counterparty: shop, direction: 'in', drops: 10_000_000n, hash: 'FAUCET' }]);
});

test('a receipt reads a payout that opened the recipient account', () => {
  // After a testnet reset a box's first payout to a shop is also what creates the shop's account.
  expect(paymentFlow(creating(box, shop, shop, 'PAYOUT'))).toMatchObject({
    counterparty: shop,
    direction: 'out',
    drops: 10_000_000n,
    hash: 'PAYOUT',
  });
});

test('reads the API v1 shape', () => {
  const flows = toFlows(box, [
    {
      meta: { delivered_amount: '10', TransactionResult: 'tesSUCCESS' },
      tx: { Account: donor, date: 0, Destination: box, hash: 'B1', TransactionType: 'Payment' },
      validated: true,
    },
  ]);

  expect(flows).toMatchObject([
    { closedAt: 946_684_800_000, direction: 'in', drops: 10n, hash: 'B1' },
  ]);
});

test('the money trail groups payouts by recipient, largest first, and ignores donations', () => {
  expect(
    moneyTrail([
      flow('out', shop, 5n),
      flow('in', donor, 100n),
      flow('out', shelter, 30n),
      flow('out', shop, 10n),
    ]),
  ).toEqual([
    { count: 1, counterparty: shelter, drops: 30n },
    { count: 2, counterparty: shop, drops: 15n },
  ]);
});

test('the balance history adds donations and payouts in ledger order, skipping undated entries', () => {
  expect(
    balanceHistory([
      flow('out', shop, 3n, { closedAt: 300 }),
      flow('in', donor, 10n, { closedAt: 100 }),
      flow('in', donor, 5n, { closedAt: 200 }),
      flow('in', donor, 99n),
    ]),
  ).toEqual([
    { date: 100, paidOut: 0n, received: 10n },
    { date: 200, paidOut: 0n, received: 15n },
    { date: 300, paidOut: 3n, received: 15n },
  ]);
});

const escrowFinish = (destination: string, amount: string): AccountTxEntry => ({
  close_time_iso: closed,
  hash: 'E1',
  meta: {
    AffectedNodes: [
      { ModifiedNode: { LedgerEntryType: 'AccountRoot', FinalFields: { Account: box } } },
      {
        DeletedNode: {
          FinalFields: { Account: donor, Amount: amount, Destination: destination },
          LedgerEntryType: 'Escrow',
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: { Account: box, TransactionType: 'EscrowFinish' },
  validated: true,
});

// A disaster fund (or a JPYC swap) delivers through EscrowFinish, not Payment; the donor is the escrow's owner.
test('a released escrow counts as a donation from the person who locked it', () => {
  expect(toFlows(box, [escrowFinish(box, '3000000')])).toEqual([
    {
      closedAt: Date.parse(closed),
      counterparty: donor,
      direction: 'in',
      drops: 3_000_000n,
      hash: 'E1',
      message: null,
    },
  ]);
  expect(toFlows(box, [escrowFinish(shop, '3000000')])).toEqual([]);
});
