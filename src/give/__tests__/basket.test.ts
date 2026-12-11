import { expect, test } from 'vite-plus/test';
import {
  basketDrops,
  basketReady,
  basketSum,
  batchFeeDrops,
  exceedsBalance,
  initialSelection,
  sharedAmount,
  splitEvenly,
} from '../basket.ts';

test('one payment is sent alone at the base fee; a batch costs ten drops times two plus one per payment', () => {
  expect(batchFeeDrops(1)).toBe(10n);
  expect(batchFeeDrops(2)).toBe(40n);
  expect(batchFeeDrops(8)).toBe(100n);
});

test('the basket is ready only when every box has a positive amount', () => {
  const drops = basketDrops(['a', 'b'], { a: '1', b: '2.5' });

  expect(basketReady(drops)).toBe(true);
  expect(basketSum(drops)).toBe(3_500_000n);
  expect(basketReady(basketDrops(['a', 'b'], { a: '1' }))).toBe(false);
  expect(basketReady([])).toBe(false);
});

test('a total over the balance counts the fee and an unknown balance blocks nothing', () => {
  expect(exceedsBalance(100n, 30n, 129n)).toBe(true);
  expect(exceedsBalance(100n, 30n, 130n)).toBe(false);
  expect(exceedsBalance(100n, 30n, null)).toBe(false);
});

test('an uneven split gives the remainder to the first box so the sum is exact', () => {
  const split = splitEvenly(['a', 'b', 'c'], 10_000_001n);

  expect(split).toEqual({ a: '3.333335', b: '3.333333', c: '3.333333' });
});

test('the reminder amount is shared only when every chosen box has the same amount', () => {
  expect(sharedAmount(['a', 'b'], { a: '5', b: '5' })).toBe('5');
  expect(sharedAmount(['a', 'b'], { a: '5', b: '6' })).toBe('');
  expect(sharedAmount(['a', 'b'], { a: '5' })).toBe('');
  expect(sharedAmount([], {})).toBe('');
});

test('the initial selection keeps the wanted boxes in page order', () => {
  const campaigns = [{ id: 'x' }, { id: 'y' }, { id: 'z' }];

  expect(initialSelection(campaigns, ['z', 'x', 'missing'])).toEqual(['x', 'z']);
});
