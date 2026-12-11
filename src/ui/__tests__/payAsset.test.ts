import { expect, test } from 'vite-plus/test';
import { assetBudget } from '../payAsset.ts';

const me = 'rMe';
const held = { mpts: [{ count: '40', id: 'ABC' }], rlusdMicro: '1500000' };
const none = { mpts: [], rlusdMicro: null };

// XRP has no asset budget: its limit comes from offlineBudget. A missing balance or issuance counts as zero.
test.each([
  ['xrp', held, null],
  ['rlusd', held, 1_500_000n],
  ['rlusd', none, 0n],
  ['mpt:ABC', held, 40n],
  ['mpt:XYZ', held, 0n],
] as const)('the %s budget with nothing pending', (asset, balances, expected) => {
  expect(assetBudget(asset, balances, [], me)).toBe(expected);
});
