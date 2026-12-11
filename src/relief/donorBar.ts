export type DonorBarKey = 'paid' | 'held' | 'returned' | 'unused';

type DonorBarSegment = {
  key: DonorBarKey;
  /** Rule-scale RLUSD, the unit the donor table uses. */
  value: number;
  /** Where the segment starts along the bar, in percent. */
  from: number;
  /** Share of the bar in tenths of a percent; the four add up to exactly 100 unless the bar is empty. */
  percent: number;
};

type Flow = {
  claimedRlusd: number;
  escrowedRlusd: number;
  reclaimedRlusd: number;
  remainingRlusd: number;
};

/** Largest-remainder rounding to 0.1 %, so the segments never add up to 99.9 or 100.1. */
export const percentsOf = (values: ReadonlyArray<number>) => {
  const total = values.reduce((sum, value) => sum + value, 0);

  if (total <= 0) {
    return values.map(() => 0);
  }

  const exact = values.map((value) => (value / total) * 1000);
  const tenths = exact.map(Math.floor);
  const spare = 1000 - tenths.reduce((sum, tenth) => sum + tenth, 0);

  exact
    .flatMap((value, index) =>
      values[index]! > 0 ? [{ index, rest: value - Math.floor(value) }] : [],
    )
    .toSorted((a, b) => b.rest - a.rest || a.index - b.index)
    .slice(0, spare)
    .forEach(({ index }) => {
      tenths[index]! += 1;
    });

  return tenths.map((tenth) => tenth / 10);
};

/**
 * One donor's budget as paid out, held in escrow, returned and not yet used. The table's Remaining column is the last
 * two together: a returned grant frees its budget again (budgetLeft counts only held and paid out grants).
 */
export const donorBarSegments = (flow: Flow): Array<DonorBarSegment> => {
  const paid = Math.max(0, flow.claimedRlusd);
  const held = Math.max(0, flow.escrowedRlusd);
  const remaining = Math.max(0, flow.remainingRlusd);
  const returned = Math.min(Math.max(0, flow.reclaimedRlusd), remaining);
  const values = [paid, held, returned, remaining - returned];
  const keys: Array<DonorBarKey> = ['paid', 'held', 'returned', 'unused'];
  const percents = percentsOf(values);

  return keys.map((key, index) => ({
    from: Math.round(percents.slice(0, index).reduce((sum, percent) => sum + percent, 0) * 10) / 10,
    key,
    percent: percents[index]!,
    value: Math.round(values[index]! * 100) / 100,
  }));
};
