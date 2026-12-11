import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { fakeLedger, hash } from '../../test/fakes.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { memo, readMemo } from '../../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import {
  bonusCheckTx,
  bonusRecipients,
  checkCancelTx,
  countsAsPledge,
  checkCashTx,
  isCheckExpired,
  type Pledge,
  readExpiredBonusChecks,
  readPledges,
  verifyBonus,
} from '../bonus.ts';

// Unix seconds: pledges close 2026-12-01T00:00:00Z, bonuses are cashable for 30 days after.
const deadline = 1_796_083_200;
const rule = {
  bonusDrops: 500_000n,
  cashByUnix: deadline + 30 * 86_400,
  deadlineUnix: deadline,
  topN: 2,
};

const pledge = (
  donor: string,
  n: number,
  ledger: number,
  createdAtUnix = deadline - 86_400,
): Pledge => ({
  createdAtUnix,
  donor,
  hash: hash(n),
  ledger,
});

test('the first donors to pledge by the deadline earn the bonus, once each, in ledger order', () => {
  const pledges = [
    pledge('rLate', 1, 50, deadline + 1),
    pledge('rB', 3, 12),
    // Same ledger as rB: the hash orders them.
    pledge('rD', 2, 12),
    // rA's second pledge never counts as another donor.
    pledge('rA', 4, 5),
    pledge('rC', 5, 20),
  ];

  expect(bonusRecipients(pledges, rule)).toEqual([
    { donor: 'rA', hash: hash(4), rank: 1 },
    { donor: 'rD', hash: hash(2), rank: 2 },
  ]);
});

test('fewer donors than topN all earn it; a pledge at the deadline counts, one a second later does not', () => {
  expect(bonusRecipients([pledge('rA', 1, 1)], { ...rule, topN: 5 })).toHaveLength(1);
  expect(bonusRecipients([pledge('rA', 1, 1, deadline)], rule)).toHaveLength(1);
  expect(bonusRecipients([pledge('rA', 1, 1, deadline + 1)], rule)).toEqual([]);
  expect(bonusRecipients([], rule)).toEqual([]);
});

test("the sponsor's Check names the donor, the pledge and the rank in a bonus memo, and a zero bonus is refused", () => {
  const tx = bonusCheckTx({
    box: 'rBox',
    recipient: { donor: 'rA', hash: hash(4), rank: 1 },
    rule,
    sponsor: 'rSponsor',
  });

  expect(tx).toMatchObject({
    Account: 'rSponsor',
    Destination: 'rA',
    // 2026-12-31T00:00:00Z in Ripple time (seconds since 2000-01-01).
    Expiration: 851_990_400,
    SendMax: '500000',
    TransactionType: 'CheckCreate',
  });
  expect(
    readMemo(tx, 'bonus', v.object({ box: v.string(), pledge: v.string(), rank: v.number() })),
  ).toEqual({ box: 'rBox', pledge: hash(4), rank: 1 });
  expect(() =>
    bonusCheckTx({
      box: 'rBox',
      recipient: { donor: 'rA', hash: hash(4), rank: 1 },
      rule: { ...rule, bonusDrops: 0n },
      sponsor: 'rSponsor',
    }),
  ).toThrow();
});

test('the donor cashes the full amount from their own account', () => {
  expect(checkCashTx({ account: 'rA', checkId: hash(9), drops: 500_000n })).toEqual({
    Account: 'rA',
    Amount: '500000',
    CheckID: hash(9),
    TransactionType: 'CheckCash',
  });
});

test('anyone can audit a bonus against the pledges and the rule', () => {
  const pledges = [pledge('rA', 4, 5), pledge('rB', 3, 12), pledge('rC', 5, 20)];

  expect(verifyBonus('rA', { box: 'rBox', pledge: hash(4), rank: 1 }, pledges, rule)).toBe(true);
  // Third place is outside topN 2; a claimed better rank or someone else's pledge fails.
  expect(verifyBonus('rC', { box: 'rBox', pledge: hash(5), rank: 3 }, pledges, rule)).toBe(false);
  expect(verifyBonus('rB', { box: 'rBox', pledge: hash(3), rank: 1 }, pledges, rule)).toBe(false);
  expect(verifyBonus('rB', { box: 'rBox', pledge: hash(4), rank: 1 }, pledges, rule)).toBe(false);
});

test('dust, RLUSD and escrows on another condition do not count as pledges', () => {
  const counts = countsAsPledge('COND');

  expect(counts({ Amount: '1000000', Condition: 'COND' })).toBe(true);
  expect(counts({ Amount: '999999', Condition: 'COND' })).toBe(false);
  expect(
    counts({
      Amount: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '100' },
      Condition: 'COND',
    }),
  ).toBe(false);
  expect(counts({ Amount: '5000000', Condition: 'OTHER' })).toBe(false);
  expect(counts({ Amount: '5000000' })).toBe(false);
});

test('a box with no condition has no pledges, without asking the ledger', async () => {
  const { calls, client } = fakeLedger({});

  expect(await readPledges(client, 'rBox', null)).toEqual([]);
  expect(calls).toEqual([]);
});

test('the sponsor cancels an expired check from their own account', () => {
  expect(checkCancelTx({ account: 'rSponsor', checkId: hash(9) })).toEqual({
    Account: 'rSponsor',
    CheckID: hash(9),
    TransactionType: 'CheckCancel',
  });
  // The ledger treats a check as expired once its close time reaches Expiration.
  expect(isCheckExpired({ expiresAtUnix: rule.cashByUnix }, rule.cashByUnix)).toBe(true);
  expect(isCheckExpired({ expiresAtUnix: rule.cashByUnix + 1 }, rule.cashByUnix)).toBe(false);
  expect(isCheckExpired({ expiresAtUnix: null }, rule.cashByUnix)).toBe(false);
});

const entry = (id: number, account: string, expiresAt: number) => ({
  Account: account,
  Destination: account === 'rSponsor' ? 'rDonor' : 'rSponsor',
  Expiration: expiresAt - RIPPLE_EPOCH,
  index: hash(id),
  PreviousTxnID: hash(id + 100),
  SendMax: '500000',
});

test("only the sponsor's own uncashed bonus checks for this box past their expiry are listed", async () => {
  const now = rule.cashByUnix;

  // Which box each check's creating transaction names; the other checks default to rBox.
  const boxOf = new Map([[hash(103), 'rOtherBox']]);

  const { client } = fakeLedger({
    account_objects: () => ({
      account_objects: [
        // Expired and ours: listed.
        entry(1, 'rSponsor', now - 1),
        // Still cashable: kept.
        entry(2, 'rSponsor', now + 1),
        // Expired, but for another box.
        entry(3, 'rSponsor', now - 1),
        // Expired, but someone else's check to us.
        entry(4, 'rDonor', now - 1),
      ],
    }),
    tx: ({ transaction }) => ({
      tx_json: {
        Memos: [
          memo('bonus', { box: boxOf.get(transaction ?? '') ?? 'rBox', pledge: hash(7), rank: 1 }),
        ],
      },
    }),
  });

  const listed = await readExpiredBonusChecks(client, 'rSponsor', 'rBox', now);

  expect(listed.map((check) => check.id)).toEqual([hash(1)]);
});
