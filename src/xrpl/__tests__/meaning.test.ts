import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { hexUtf8 } from '../hex.ts';
import { memo, purposeOf, readMemo, withMeaning } from '../meaning.ts';

const release = v.object({ event: v.string() });

test('a memo reads back by its kind and shape only', () => {
  const tx = { Memos: [memo('return', { reason: 'expired' }), memo('release', { event: 'EQ1' })] };

  expect(readMemo(tx, 'release', release)).toEqual({ event: 'EQ1' });
  expect(readMemo(tx, 'return', release)).toBeNull();
  expect(readMemo(tx, 'gift', release)).toBeNull();
  expect(readMemo({ TransactionType: 'Payment' }, 'release', release)).toBeNull();

  const notJson = {
    Memos: [{ Memo: { MemoData: hexUtf8('{'), MemoType: memo('release', {}).Memo.MemoType } }],
  };

  expect(readMemo(notJson, 'release', release)).toBeNull();
});

test('a gift names its purpose by DestinationTag; no tag or an undefined one counts as general', () => {
  expect([1, 2, 3, 4].map(purposeOf)).toEqual(['general', 'gienkin', 'shienkin', 'sonae']);
  expect(purposeOf(undefined)).toBe('general');
  expect(purposeOf(99)).toBe('general');
});

// rippled (STTx.cpp isMemoOkay) serializes the Memos array and refuses it above 1024 bytes: field IDs, length prefixes
// and the object markers count too. A gift memo of 970 message characters serializes to exactly 1024 bytes.
test('a memo the ledger would refuse for size is refused before it is signed', () => {
  expect(memo('gift', { message: 'x'.repeat(970) }).Memo.MemoData).toHaveLength(1968);
  expect(() => memo('gift', { message: 'x'.repeat(971) })).toThrow(/1025 bytes/);
  // The message's own bytes, not its characters: 324 kanji are 972 bytes.
  expect(() => memo('gift', { message: '鶴'.repeat(324) })).toThrow(/1026 bytes/);
});

// "ECO" (0x45434F): anyone can count xrpeco's transactions from the ledger alone.
test('the xrp.eco SourceTag replaces any other', () => {
  expect(withMeaning({ SourceTag: 1, TransactionType: 'Payment' }).SourceTag).toBe(4_539_215);
});
