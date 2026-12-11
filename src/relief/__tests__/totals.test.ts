import { expect, test } from 'vite-plus/test';
import { eligibleZoneCount, reliefTotals } from '../totals.ts';

test('totals add up each donor flow and count only the active and expired-ready grants', () => {
  const totals = reliefTotals(
    [
      { claimedRlusd: 10, escrowedRlusd: 100, reclaimedRlusd: 1 },
      { claimedRlusd: 5, escrowedRlusd: 50, reclaimedRlusd: 2 },
    ],
    [{ status: 'escrowed' }, { status: 'expired_ready' }, { status: 'claimed' }],
  );

  expect(totals).toEqual({
    activeCount: 2,
    expiredReadyCount: 1,
    totalClaimed: 15,
    totalEscrowed: 150,
    totalReclaimed: 3,
  });
});

test('a ward is eligible when the Support Act covers it, not when it lacks that cover', () => {
  const covered = { population: 66_680, tally: { halfDestroyed: 0, lost: 10, uninhabitable: 0 } };
  const uncovered = { population: 66_680, tally: { halfDestroyed: 2, lost: 0, uninhabitable: 0 } };

  expect(
    eligibleZoneCount([covered, uncovered], {
      municipalities: [covered, uncovered],
      population: 66_680,
    }),
  ).toBe(1);
});
