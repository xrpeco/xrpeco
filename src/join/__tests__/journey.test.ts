import { expect, test } from 'vite-plus/test';
import { memo } from '../../xrpl/meaning.ts';
import { currentJourneyStep, hasGiven, hasReturned } from '../journey.ts';

test('the first unfinished step is shown, skipping past the wallet only once it exists', () => {
  expect(currentJourneyStep(false, false)).toBe(1);
  expect(currentJourneyStep(true, false)).toBe(2);
  expect(currentJourneyStep(true, true)).toBe(3);
});

const me = 'rMe';
const giftMemos = [memo('gift', { box: 'b1' })];

test('step 3 ticks only for a successful gift this wallet sent', () => {
  expect(
    hasGiven(me, [
      { meta: { TransactionResult: 'tesSUCCESS' }, tx_json: { Account: me, Memos: giftMemos } },
    ]),
  ).toBe(true);
  // A refused gift, a gift someone else sent to this wallet, and a payment without the gift memo do not count.
  expect(
    hasGiven(me, [
      {
        meta: { TransactionResult: 'tecUNFUNDED_PAYMENT' },
        tx_json: { Account: me, Memos: giftMemos },
      },
      {
        meta: { TransactionResult: 'tesSUCCESS' },
        tx_json: { Account: 'rOther', Memos: giftMemos },
      },
      { meta: { TransactionResult: 'tesSUCCESS' }, tx_json: { Account: me } },
    ]),
  ).toBe(false);
});

test('step 4 ticks only for a successful EscrowCancel this wallet submitted', () => {
  expect(
    hasReturned(me, [
      {
        meta: { TransactionResult: 'tesSUCCESS' },
        tx_json: { Account: me, TransactionType: 'EscrowCancel' },
      },
    ]),
  ).toBe(true);
  expect(
    hasReturned(me, [
      {
        meta: { TransactionResult: 'tecNO_PERMISSION' },
        tx_json: { Account: me, TransactionType: 'EscrowCancel' },
      },
      {
        meta: { TransactionResult: 'tesSUCCESS' },
        tx_json: { Account: 'rOther', TransactionType: 'EscrowCancel' },
      },
      {
        meta: { TransactionResult: 'tesSUCCESS' },
        tx_json: { Account: me, TransactionType: 'Payment' },
      },
    ]),
  ).toBe(false);
});
