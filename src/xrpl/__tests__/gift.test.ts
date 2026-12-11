import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import type { TxJson } from 'xrp-dev/codec';
import { testWallet } from '../../test/fakes.ts';
import { giftPayment } from '../gift.ts';
import { hexUtf8 } from '../hex.ts';
import { messageMemo, toFlows, type AccountTxEntry } from '../ledger.ts';
import { readMemo } from '../meaning.ts';

const donor = testWallet(1).address;
const box = testWallet(2).address;

const gift = (over: Partial<Parameters<typeof giftPayment>[0]> = {}) =>
  giftPayment({
    account: donor,
    box: 'box-1',
    destination: box,
    drops: 2_000_000n,
    nonce: 'attempt-1',
    ...over,
  });

const entryFor = (tx: TxJson): AccountTxEntry => ({
  close_time_iso: '2026-12-01T00:00:00Z',
  hash: 'A'.repeat(64),
  meta: { delivered_amount: '2000000', TransactionResult: 'tesSUCCESS' },
  tx_json: { Account: donor, Destination: box, TransactionType: 'Payment', ...tx },
  validated: true,
});

// docs/transactions.md: DestinationTag 1 general, 2 gienkin (義援金), 3 shienkin, 4 sonae.
test('a gift says what it is for, which box, and carries the note', () => {
  const tx = gift({ message: '  がんばれ  ', purpose: 'gienkin' });

  expect(tx).toMatchObject({
    Amount: '2000000',
    Destination: box,
    DestinationTag: 2,
    TransactionType: 'Payment',
  });
  expect(gift().DestinationTag).toBe(1);

  expect(
    readMemo(tx, 'gift', v.object({ box: v.string(), message: v.optional(v.string()) })),
  ).toEqual({
    box: 'box-1',
    message: 'がんばれ',
  });
});

test('the same attempt gives the same InvoiceID; a new attempt, amount or box gives another', () => {
  const first = gift().InvoiceID;

  expect(first).toMatch(/^[0-9A-F]{64}$/);
  expect(gift().InvoiceID).toBe(first);
  expect(gift({ nonce: 'attempt-2' }).InvoiceID).not.toBe(first);
  expect(gift({ drops: 3_000_000n }).InvoiceID).not.toBe(first);
  expect(gift({ box: 'box-2' }).InvoiceID).not.toBe(first);
});

test('the ledger reader gets the note from gift/v1 and from the older plain xrp.eco/msg memo', () => {
  const [fresh] = toFlows(box, [
    entryFor({ ...gift({ message: 'new note' }), SourceTag: 4_539_215 }),
  ]);

  const [older] = toFlows(box, [entryFor({ Memos: [messageMemo('old note')] })]);
  const [bare] = toFlows(box, [entryFor({ Memos: [{ Memo: { MemoData: hexUtf8('x') } }] })]);

  expect(fresh).toMatchObject({ message: 'new note', purpose: 1, sourceTag: 4_539_215 });
  expect(older).toMatchObject({ message: 'old note' });
  expect(older?.purpose).toBeUndefined();
  expect(bare?.message).toBeNull();
});
