import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { escrowFinishTx } from '../../xrpl/escrow.ts';
import { fromHex } from '../../xrpl/hex.ts';
import { accountTxEntry } from '../../xrpl/ledger.ts';
import { readMemo } from '../../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import {
  countMatchReleases,
  tooLateToFinish,
  escrowKey,
  giftsRefusal,
  matchCreateMemo,
  matchEscrowTx,
  matchFinishMemo,
  matchFinishTx,
  matchKeys,
  nextRelease,
  pickGifts,
  readGift,
} from '../match.ts';

const BOX = 'rUmPFmwBDoQJpfA3vRPbwCikGzDFEdYgBq';
const SPONSOR = 'rsneKBVPGMaL9rsT32h5Z3XS8mUzgMQSuu';
const DONOR = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const ref = { campaign: 'c1', slot: '00112233445566AA', sponsor: SPONSOR };

test('only the secret opens a slot, and each slot has its own key', async () => {
  const keys = await matchKeys('secret', ref);
  const preimage = fromHex(keys.fulfillment.slice('A0228020'.length));

  expect(keys.condition).toBe(`A0258020${bytesToHex(sha256(preimage))}810120`);
  expect(await matchKeys('secret', ref)).toEqual(keys);

  const others = await Promise.all([
    matchKeys('other secret', ref),
    matchKeys('secret', { ...ref, slot: '00112233445566AB' }),
    matchKeys('secret', { ...ref, campaign: 'c2' }),
    matchKeys('secret', { ...ref, sponsor: BOX }),
  ]);

  expect(new Set([keys, ...others].map((item) => item.condition)).size).toBe(5);
});

test('a match escrow is locked to the box until CancelAfter and says which box and unit it is for', async () => {
  const now = new Date('2026-12-01T00:00:00Z');
  const { condition } = await matchKeys('secret', ref);

  const tx = matchEscrowTx({
    ...ref,
    box: BOX,
    cancelAfter: new Date('2026-12-31T00:00:00Z'),
    condition,
    now,
    unitDrops: 10_000_000n,
  });

  expect(tx).toMatchObject({
    Account: SPONSOR,
    Amount: '10000000',
    CancelAfter: Date.parse('2026-12-31T00:00:00Z') / 1000 - RIPPLE_EPOCH,
    Condition: condition,
    Destination: BOX,
    TransactionType: 'EscrowCreate',
  });
  expect(readMemo(tx, 'match', matchCreateMemo)).toEqual({
    campaign: 'c1',
    slot: ref.slot,
    unit: '10000000',
  });
});

test('a release can cite up to 12 gifts and still stay under the 1 KB memo limit', () => {
  const escrow = {
    Account: SPONSOR,
    Amount: '10000000',
    Destination: BOX,
    PreviousTxnID: 'A'.repeat(64),
    sequence: 5,
  };

  const gifts = Array.from({ length: 12 }, (_, index) =>
    index.toString(16).toUpperCase().padStart(64, 'F'),
  );

  const tx = matchFinishTx(BOX, escrow, 'A0228020'.padEnd(72, '0'), gifts);

  expect(readMemo(tx, 'match', matchFinishMemo)).toEqual({ gifts });
  expect(() => matchFinishTx(BOX, escrow, 'A0228020', [...gifts, ...gifts.slice(0, 3)])).toThrow(
    /1024/,
  );
});

type Delivered = string | { currency: string; issuer: string; value: string };

const answer = (
  delivered: Delivered,
  {
    amount = delivered,
    destination = BOX,
    from = DONOR,
    result = 'tesSUCCESS',
    validated = true,
  }: {
    amount?: Delivered;
    destination?: string;
    from?: string;
    result?: string;
    validated?: boolean;
  } = {},
  version: 1 | 2,
) => {
  const tx = {
    Account: from,
    Amount: amount,
    Destination: destination,
    TransactionType: 'Payment',
  };
  const rest = { meta: { delivered_amount: delivered, TransactionResult: result }, validated };

  // API v1 (a `tx` request without api_version) puts the transaction at the top level; v2 nests it in tx_json.
  return version === 1 ? { ...tx, ...rest } : { ...rest, tx_json: tx };
};

test.each([1, 2] as const)(
  'only a validated XRP payment to this box counts as a gift, for what arrived (API v%i)',
  (version) => {
    expect(readGift(answer('10000000', {}, version), BOX)).toEqual({
      gift: { date: null, drops: 10_000_000n, from: DONOR },
    });
    // A partial payment asked for 100 XRP and delivered 10: the gift is 10.
    expect(readGift(answer('10000000', { amount: '100000000' }, version), BOX).gift?.drops).toBe(
      10_000_000n,
    );
    expect(
      readGift({ ...answer('10000000', {}, version), date: 770_000_000 }, BOX).gift?.date,
    ).toBe(770_000_000);
    expect(readGift(answer('10000000', { validated: false }, version), BOX).refusal).toBe(
      'not_validated',
    );
    expect(readGift(answer('0', { result: 'tecUNFUNDED_PAYMENT' }, version), BOX).refusal).toBe(
      'not_xrp_payment',
    );
    expect(readGift(answer('10000000', { destination: SPONSOR }, version), BOX).refusal).toBe(
      'wrong_box',
    );
    expect(
      readGift(answer({ currency: 'USD', issuer: SPONSOR, value: '50' }, {}, version), BOX).refusal,
    ).toBe('not_xrp_payment');
  },
);

const donorGift = (drops: bigint, from = DONOR, date: number | null = null) => ({
  date,
  drops,
  from,
});

test('small gifts of one donor can add up to a unit, but not gifts of different donors', () => {
  const g = donorGift;

  expect(giftsRefusal([g(4_000_000n), g(6_000_000n)], 10_000_000n)).toBeNull();
  expect(giftsRefusal([g(4_000_000n), g(5_999_999n)], 10_000_000n)).toBe('too_small');
  expect(giftsRefusal([g(4_000_000n), g(6_000_000n, SPONSOR)], 10_000_000n)).toBe('mixed_donors');
  expect(giftsRefusal([], 1n)).toBe('too_small');
});

test('a gift from the box or its organizer earns no match, whoever else gave', () => {
  const gift = donorGift(10_000_000n, BOX);
  const organizers = new Set([BOX, SPONSOR]);

  expect(giftsRefusal([gift], 10_000_000n, organizers)).toBe('organizer_gift');
  expect(giftsRefusal([donorGift(10_000_000n, SPONSOR)], 1n, organizers)).toBe('organizer_gift');
  expect(giftsRefusal([donorGift(10_000_000n)], 10_000_000n, organizers)).toBeNull();
});

test('a gift made before the sponsor locked the unit is not made for the match', () => {
  // Ripple time of 2026-12-10T06:00:00Z, as the EscrowCreate's close time shows it.
  const lockedAt = 850_197_600;

  expect(giftsRefusal([donorGift(10n, DONOR, lockedAt - 1)], 10n, new Set(), lockedAt)).toBe(
    'before_escrow',
  );
  expect(giftsRefusal([donorGift(10n, DONOR, null)], 10n, new Set(), lockedAt)).toBe(
    'before_escrow',
  );
  expect(giftsRefusal([donorGift(10n, DONOR, lockedAt)], 10n, new Set(), lockedAt)).toBeNull();
  expect(
    giftsRefusal(
      [donorGift(5n, DONOR, lockedAt + 5), donorGift(5n, DONOR, lockedAt - 1)],
      10n,
      new Set(),
      lockedAt,
    ),
  ).toBe('before_escrow');
});

test('the fewest, largest unused gifts are picked, within what one release can cite', () => {
  const gifts = [1n, 5n, 2n, 4n].map((drops, index) => ({ drops, hash: `G${index}` }));

  expect(pickGifts(gifts, 9n)?.map((gift) => gift.hash)).toEqual(['G1', 'G3']);
  expect(pickGifts(gifts, 11n)?.map((gift) => gift.hash)).toEqual(['G1', 'G3', 'G2']);
  expect(pickGifts(gifts, 12n)?.map((gift) => gift.hash)).toEqual(['G1', 'G3', 'G2', 'G0']);
  expect(pickGifts(gifts, 13n)).toBeNull();

  const tiny = Array.from({ length: 13 }, (_, index) => ({
    drops: 1n,
    hash: `T${index}`,
  }));

  expect(pickGifts(tiny, 12n)).toHaveLength(12);
  expect(pickGifts(tiny, 13n)).toBeNull();
});

// The answer is withheld 120 seconds before CancelAfter, so the donor has time to sign before the ledger refuses.
test('an escrow that is about to expire, or has no expiry, gets no answer', () => {
  const now = 1_800_000_000;
  const cancelAfter = now - RIPPLE_EPOCH + 120;

  expect(tooLateToFinish(cancelAfter + 1, now)).toBe(false);
  expect(tooLateToFinish(cancelAfter, now)).toBe(true);
  expect(tooLateToFinish(undefined, now)).toBe(true);
});

const unitEscrow = (sequence: number) => ({ Account: SPONSOR, sequence });
const unitDrops = () => 10n;
const giftOf = (hash: string, drops: bigint) => ({ drops, hash });

test('a unit whose answer was already handed out is finished with those same gifts first', () => {
  const open = [unitEscrow(1), unitEscrow(2)];
  const mine = [giftOf('AA', 6n), giftOf('BB', 4n), giftOf('CC', 20n)];

  const asked = [
    { escrow: escrowKey(SPONSOR, 2), gift: 'AA' },
    { escrow: escrowKey(SPONSOR, 2), gift: 'BB' },
  ];

  const next = nextRelease(open, unitDrops, mine, asked, []);

  expect(next?.escrow.sequence).toBe(2);
  expect(next?.picked.map((gift) => gift.hash)).toEqual(['AA', 'BB']);
});

test('a gift that opened a unit is not offered again, and a unit someone just claimed is skipped', () => {
  const open = [unitEscrow(1), unitEscrow(2)];
  const mine = [giftOf('AA', 10n), giftOf('CC', 10n)];

  // AA finished unit 1 (it left the ledger), so only CC is free; unit 2 is taken by another donor's claim.
  const spent = [{ escrow: escrowKey(SPONSOR, 9), gift: 'AA' }];

  expect(nextRelease(open, unitDrops, mine, spent, [escrowKey(SPONSOR, 2)])?.picked).toEqual([
    giftOf('CC', 10n),
  ]);
  expect(nextRelease([unitEscrow(2)], unitDrops, mine, spent, [escrowKey(SPONSOR, 2)])).toBeNull();

  // A pending claim that includes gifts the visitor does not own is somebody else's: not resumed.
  const others = [{ escrow: escrowKey(SPONSOR, 1), gift: 'ZZ' }];

  expect(nextRelease([unitEscrow(1)], unitDrops, [giftOf('CC', 10n)], others, [])).toBeNull();
});

test('released units are counted from the box’s ledger history: validated match finishes into this box only', () => {
  const box = 'rBox';
  const unit = { Account: 'rSponsor', Condition: 'C', sequence: 1 };
  const finish = (
    over: { destination?: string; memo?: boolean; result?: string; validated?: boolean } = {},
  ) =>
    v.parse(accountTxEntry, {
      meta: {
        AffectedNodes: [
          {
            DeletedNode: {
              FinalFields: { Destination: over.destination ?? box },
              LedgerEntryType: 'Escrow',
            },
          },
        ],
        TransactionResult: over.result ?? 'tesSUCCESS',
      },
      tx_json:
        over.memo === false
          ? escrowFinishTx('rDonor', unit, 'F')
          : matchFinishTx('rDonor', unit, 'F', ['A'.repeat(64)]),
      validated: over.validated ?? true,
    });

  expect(
    countMatchReleases(
      [
        finish(),
        finish(),
        finish({ destination: 'rOther' }),
        finish({ memo: false }),
        finish({ result: 'tecNO_PERMISSION' }),
        finish({ validated: false }),
      ],
      box,
    ),
  ).toBe(2);
});
