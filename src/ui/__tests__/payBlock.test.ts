import { expect, test } from 'vite-plus/test';
import { signBlockReason } from '../payBlock.ts';

const none = { amountValid: true, overAsset: false, overBudget: false, overCap: false };

test('over the per-payment cap is reported even when the amount does not parse', () => {
  expect(signBlockReason({ ...none, amountValid: false, overCap: true })).toBe('cap');
});

test('an amount over the XRP budget is reported as budget', () => {
  expect(signBlockReason({ ...none, overBudget: true })).toBe('budget');
});

test('an amount over the RLUSD or voucher balance is reported as asset', () => {
  expect(signBlockReason({ ...none, overAsset: true })).toBe('asset');
});

test('budget wins over asset when both are exceeded', () => {
  expect(signBlockReason({ ...none, overBudget: true, overAsset: true })).toBe('budget');
});

test('an invalid amount is not blamed on budget or asset', () => {
  expect(signBlockReason({ ...none, amountValid: false, overBudget: true })).toBeNull();
});
