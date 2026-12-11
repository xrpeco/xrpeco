import { expect, test } from 'vite-plus/test';
import { bonusRule, parseBonusForm } from '../bonusForm.ts';

test('the form is ready only with a wallet, a positive bonus, and positive counts', () => {
  const base = { bonusDrops: 5_000_000n, days: '30', hasWallet: true, topN: '10' };

  expect(parseBonusForm(base).ready).toBe(true);
  expect(parseBonusForm({ ...base, hasWallet: false }).ready).toBe(false);
  expect(parseBonusForm({ ...base, bonusDrops: null }).ready).toBe(false);
  expect(parseBonusForm({ ...base, bonusDrops: 0n }).ready).toBe(false);
  expect(parseBonusForm({ ...base, topN: '0' }).ready).toBe(false);
  expect(parseBonusForm({ ...base, days: '1000' }).ready).toBe(false);
});

test('counts are digit-only and bounded by their field width', () => {
  expect(parseBonusForm({ bonusDrops: 1n, days: '7', hasWallet: true, topN: '9999' }).top).toBe(
    9999,
  );
  expect(parseBonusForm({ bonusDrops: 1n, days: '7', hasWallet: true, topN: '10000' }).top).toBe(0);
  expect(parseBonusForm({ bonusDrops: 1n, days: '1.5', hasWallet: true, topN: '3' }).cashDays).toBe(
    0,
  );
});

test('the cash deadline is counted in whole days from now', () => {
  const rule = bonusRule({
    bonusDrops: 2n,
    cashDays: 3,
    deadlineMs: 1_700_000_000_500,
    nowUnix: 1000,
    topN: 4,
  });

  expect(rule).toEqual({
    bonusDrops: 2n,
    cashByUnix: 1000 + 3 * 86_400,
    deadlineUnix: 1_700_000_000,
    topN: 4,
  });
});
