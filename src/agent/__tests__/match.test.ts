import { expect, test } from 'vite-plus/test';
import type { AccountTxEntry } from '../../xrpl/ledger.ts';
import { memo } from '../../xrpl/meaning.ts';
import { matchedFor, matchReleasesFrom } from '../tools.ts';

const box = 'rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH';
const sponsor = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const giftA = 'A'.repeat(64);
const giftB = 'B'.repeat(64);

const finish = (hash: string, gifts: Array<string>, drops: string): AccountTxEntry => ({
  hash,
  meta: {
    AffectedNodes: [
      {
        DeletedNode: {
          FinalFields: { Account: sponsor, Amount: drops, Destination: box },
          LedgerEntryType: 'Escrow',
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: {
    Account: sponsor,
    Memos: [memo('match', { gifts })],
    TransactionType: 'EscrowFinish',
  },
  validated: true,
});

test('match: each gift lists the releases that cite it, and says how many gifts a release covers', () => {
  const releases = matchReleasesFrom(box, [
    finish('1'.repeat(64), [giftA], '5000000'),
    finish('2'.repeat(64), [giftA, giftB], '3000000'),
  ]);

  expect(releases.get(giftA)).toEqual([
    { drops: 5_000_000n, hash: '1'.repeat(64), shared: 1 },
    { drops: 3_000_000n, hash: '2'.repeat(64), shared: 2 },
  ]);

  expect(releases.get(giftB)).toEqual([{ drops: 3_000_000n, hash: '2'.repeat(64), shared: 2 }]);
});

test('match: a release that failed, or cites nothing in the match/v1 shape, matches no gift', () => {
  const failed = finish('3'.repeat(64), [giftA], '1000000');
  failed.meta = { AffectedNodes: [], TransactionResult: 'tecNO_PERMISSION' };

  const notHashes = finish('4'.repeat(64), ['not-a-hash'], '1000000');

  expect(matchReleasesFrom(box, [failed, notHashes]).size).toBe(0);
});

test.each([
  { complete: true, history: 'whole history', matched: [] },
  { complete: false, history: 'history cut off before the gift', matched: 'unknown' },
])('a gift no release cites in the box’s $history is matched $matched', ({ complete, matched }) => {
  const byGift = matchReleasesFrom(box, [finish('C'.repeat(64), [giftB], '5000000')]);

  expect(matchedFor({ byGift, complete }, giftA, 'https://xrp.eco')).toEqual(matched);
});
