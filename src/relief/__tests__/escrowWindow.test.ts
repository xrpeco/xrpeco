import { expect, test } from 'vite-plus/test';
import { escrowWindow } from '../escrowWindow.ts';

const grant = { cancelAfterUnix: 1_796_000_200, createdAtUnix: 1_796_000_000 };

test('the remaining share falls from 100 to 1 across the window', () => {
  expect(escrowWindow(grant, 1_796_000_000)).toEqual({ kind: 'active', remainingPercent: 100 });
  expect(escrowWindow(grant, 1_796_000_100)).toEqual({ kind: 'active', remainingPercent: 50 });
  expect(escrowWindow(grant, 1_796_000_199)).toEqual({ kind: 'active', remainingPercent: 1 });
});

test('a clock behind the ledger reads as the full window, not above 100', () => {
  expect(escrowWindow(grant, 1_795_999_000)).toEqual({ kind: 'active', remainingPercent: 100 });
});

test('at and after CancelAfter the escrow is expired', () => {
  expect(escrowWindow(grant, 1_796_000_200)).toEqual({ kind: 'expired' });
  expect(escrowWindow(grant, 1_796_999_999)).toEqual({ kind: 'expired' });
});

test('no creation time means no ratio is invented', () => {
  expect(escrowWindow({ ...grant, createdAtUnix: 946_684_800 }, 1_796_000_100)).toEqual({
    kind: 'unknown',
  });
  expect(escrowWindow({ ...grant, createdAtUnix: 1_796_000_300 }, 1_796_000_100)).toEqual({
    kind: 'unknown',
  });
});

test('an expired escrow stays expired even without a creation time', () => {
  expect(escrowWindow({ ...grant, createdAtUnix: 946_684_800 }, 1_796_000_300)).toEqual({
    kind: 'expired',
  });
});
