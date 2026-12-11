import { expect, test } from 'vite-plus/test';
import { payableDrops } from '../delegationForm.ts';

const ok = { available: 10n, drops: 5n, hasProblem: false, to: 'rDest' };

test('payable amount passes through when covered and destination is valid', () => {
  expect(payableDrops(ok)).toBe(5n);
  expect(payableDrops({ ...ok, drops: 10n })).toBe(10n);
});

test('blocks a missing, zero, or over-balance amount', () => {
  expect(payableDrops({ ...ok, drops: null })).toBeNull();
  expect(payableDrops({ ...ok, drops: 0n })).toBeNull();
  expect(payableDrops({ ...ok, drops: 11n })).toBeNull();
});

test('blocks an empty or rejected destination', () => {
  expect(payableDrops({ ...ok, to: '' })).toBeNull();
  expect(payableDrops({ ...ok, hasProblem: true })).toBeNull();
});
