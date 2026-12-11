import { expect, test } from 'vite-plus/test';
import type { LedgerEscrow } from '../../relief/engine.ts';
import { lastCycle, planRefill } from '../refill.ts';

type Claimed = Pick<LedgerEscrow, 'donorId' | 'householdId' | 'lockedRlusd'>;

test('a household sends back what it claimed, to the donor it came from', () => {
  expect(
    planRefill([{ lockedRlusd: 16.25, donorId: 'metro', householdId: 'hh-sato' }], {
      'hh-sato': 16.25,
    }),
  ).toEqual([{ amountRlusd: 16.25, donorId: 'metro', householdId: 'hh-sato' }]);
});

test('it never sends more than the household holds, and the latest claims go back first', () => {
  // Newest first: the household holds only the national claim now; the older metro claim was already returned.
  const claimed: Array<Claimed> = [
    { lockedRlusd: 22.45, donorId: 'national', householdId: 'hh-sato' },
    { lockedRlusd: 16.25, donorId: 'metro', householdId: 'hh-sato' },
  ];

  expect(planRefill(claimed, { 'hh-sato': 22.45 })).toEqual([
    { amountRlusd: 22.45, donorId: 'national', householdId: 'hh-sato' },
  ]);
  expect(planRefill(claimed, { 'hh-sato': 30 })).toEqual([
    { amountRlusd: 22.45, donorId: 'national', householdId: 'hh-sato' },
    { amountRlusd: 7.55, donorId: 'metro', householdId: 'hh-sato' },
  ]);
});

test('a second run after a refill plans nothing, and sums cents without float drift', () => {
  const claimed: Array<Claimed> = [
    { lockedRlusd: 16.25, donorId: 'metro', householdId: 'hh-sato' },
  ];

  expect(planRefill(claimed, { 'hh-sato': 0 })).toEqual([]);
  expect(planRefill(claimed, {})).toEqual([]);

  expect(
    planRefill(
      [
        { lockedRlusd: 0.1, donorId: 'metro', householdId: 'hh-sato' },
        { lockedRlusd: 0.2, donorId: 'metro', householdId: 'hh-sato' },
      ],
      { 'hh-sato': 1 },
    ),
  ).toEqual([{ amountRlusd: 0.3, donorId: 'metro', householdId: 'hh-sato' }]);
});

test('the last cycle is the newest escrow per donor for that household only', () => {
  const escrows: Array<Claimed> = [
    { lockedRlusd: 22.45, donorId: 'national', householdId: 'hh-sato' },
    { lockedRlusd: 15.25, donorId: 'national', householdId: 'hh-suzuki' },
    { lockedRlusd: 16.25, donorId: 'metro', householdId: 'hh-sato' },
    { lockedRlusd: 20, donorId: 'national', householdId: 'hh-sato' },
  ];

  expect(lastCycle(escrows, 'hh-sato')).toEqual({ metro: 16.25, national: 22.45 });
  expect(lastCycle(escrows, 'unknown')).toEqual({});
});
