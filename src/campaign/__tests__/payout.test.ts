import { expect, test } from 'vite-plus/test';
import { memo } from '../../xrpl/meaning.ts';
import { classifyPayout } from '../payout.ts';

const BOX = 'rBox';
const OTHER = 'rOther';

const paid = {
  Account: BOX,
  Destination: OTHER,
  TransactionType: 'Payment',
  meta: { TransactionResult: 'tesSUCCESS' },
  validated: true,
};

test('a validated successful payment from the box is a payout', () => {
  expect(classifyPayout(paid, BOX)).toBe('payout');
});

test('an unvalidated transaction is pending, not rejected', () => {
  expect(classifyPayout({ ...paid, validated: false }, BOX)).toBe('pending');
});

test.each([
  ['a payment from another account', { ...paid, Account: OTHER }],
  ['a payment to the box', { ...paid, Destination: BOX }],
  ['a failed payment', { ...paid, meta: { TransactionResult: 'tecPATH_DRY' } }],
  ['a transaction that is not a payment', { ...paid, TransactionType: 'OfferCreate' }],
])('%s is not a payout', (_, tx) => {
  expect(classifyPayout(tx, BOX)).toBe('not-payout');
});

test('a transfer the box makes into a voucher program is not a payout', () => {
  const funding = { ...paid, Memos: [memo('voucher-fund', { box: 'shop-1', issuer: OTHER })] };

  expect(classifyPayout(funding, BOX)).toBe('not-payout');
});

test('a payment the box makes with a payout memo is still a payout', () => {
  const spending = { ...paid, Memos: [memo('payout', { reason: 'shelter' })] };

  expect(classifyPayout(spending, BOX)).toBe('payout');
});
