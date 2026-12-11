import { expect, test } from 'vite-plus/test';
import type { Flow } from '../../xrpl/ledger.ts';
import type { RlusdFlow } from '../../xrpl/rlusd.ts';
import { citeChoices, receiptKind, spendingPayouts } from '../payout.ts';

const xrpGift: Flow = {
  closedAt: 4000,
  counterparty: 'rDonor',
  direction: 'in',
  drops: 9_000_000n,
  hash: 'X0',
  message: null,
};

const xrpPayout: Flow = {
  closedAt: 3000,
  counterparty: 'rShop',
  direction: 'out',
  drops: 5_250_000n,
  hash: 'X1',
  message: null,
};

const rlusdPayout: RlusdFlow = {
  closedAt: 3500,
  counterparty: 'rFoodBank',
  direction: 'out',
  hash: 'R1',
  message: null,
  micro: 1_500_000n,
};

test('the payouts a report can cite are the XRP and RLUSD rows leaving the box, each in its own currency', () => {
  expect(spendingPayouts([xrpGift, xrpPayout], [rlusdPayout])).toEqual([
    { amount: '1.5', closedAt: 3500, counterparty: 'rFoodBank', currency: 'RLUSD', hash: 'R1' },
    { amount: '5.25', closedAt: 3000, counterparty: 'rShop', currency: 'XRP', hash: 'X1' },
  ]);
});

test('payouts no report cites are offered first, so an old unexplained payout can still be cited', () => {
  const payouts = Array.from({ length: 25 }, (_, index) => ({
    amount: '1',
    closedAt: 100 - index,
    counterparty: 'rShop',
    currency: 'XRP' as const,
    hash: `P${index}`,
  }));
  const cited = new Set(payouts.slice(0, 20).map((payout) => payout.hash));

  expect(
    citeChoices(payouts, cited)
      .slice(0, 5)
      .map((payout) => payout.hash),
  ).toEqual(['P20', 'P21', 'P22', 'P23', 'P24']);
});

const payment = { Account: 'rDonor', Destination: 'rBox', TransactionType: 'Payment' };

test('a receipt is titled by what the transaction did for the box', () => {
  expect(receiptKind({ box: 'rBox', result: 'tesSUCCESS', tx: payment, validated: true })).toBe(
    'gift',
  );
  expect(
    receiptKind({
      box: 'rBox',
      result: 'tesSUCCESS',
      tx: { ...payment, Account: 'rBox', Destination: 'rShop' },
      validated: true,
    }),
  ).toBe('payout');
});

test('a failed, unvalidated, non-payment or box-less transaction is never titled a donation', () => {
  expect(receiptKind({ box: 'rBox', result: 'tecPATH_DRY', tx: payment, validated: true })).toBe(
    'other',
  );
  expect(receiptKind({ box: 'rBox', result: 'tesSUCCESS', tx: payment, validated: false })).toBe(
    'other',
  );
  expect(
    receiptKind({
      box: 'rBox',
      result: 'tesSUCCESS',
      tx: { ...payment, TransactionType: 'EscrowCreate' },
      validated: true,
    }),
  ).toBe('other');
  expect(receiptKind({ box: null, result: 'tesSUCCESS', tx: payment, validated: true })).toBe(
    'other',
  );
});
