import { expect, test } from 'vite-plus/test';
import { donorBarSegments, percentsOf } from '../donorBar.ts';

const flow = { claimedRlusd: 0, escrowedRlusd: 0, reclaimedRlusd: 0, remainingRlusd: 0 };
const sum = (list: ReadonlyArray<number>) => Math.round(list.reduce((a, b) => a + b, 0) * 10) / 10;

test('the segments of a donor add up to exactly 100 %, even when thirds do not divide', () => {
  const segments = donorBarSegments({
    claimedRlusd: 100,
    escrowedRlusd: 100,
    reclaimedRlusd: 0,
    remainingRlusd: 100,
  });

  expect(segments.map(({ percent }) => percent)).toEqual([33.4, 33.3, 0, 33.3]);
  expect(sum(segments.map(({ percent }) => percent))).toBe(100);
});

test('the returned amount is part of Remaining, so the table column stays the sum of the last two segments', () => {
  const segments = donorBarSegments({
    claimedRlusd: 40,
    escrowedRlusd: 10,
    reclaimedRlusd: 5,
    remainingRlusd: 50,
  });

  expect(segments.map(({ key, value }) => [key, value])).toEqual([
    ['paid', 40],
    ['held', 10],
    ['returned', 5],
    ['unused', 45],
  ]);
});

test('a budget that is all returned or all unused fills the bar with that one segment', () => {
  expect(
    donorBarSegments({ ...flow, reclaimedRlusd: 80, remainingRlusd: 80 }).map((s) => s.percent),
  ).toEqual([0, 0, 100, 0]);
  expect(donorBarSegments({ ...flow, remainingRlusd: 80 }).map((s) => s.percent)).toEqual([
    0, 0, 0, 100,
  ]);
});

test('a zero budget gives an empty bar, not NaN', () => {
  expect(donorBarSegments(flow).map((s) => s.percent)).toEqual([0, 0, 0, 0]);
  expect(percentsOf([])).toEqual([]);
});

test('a sliver that rounds to nothing keeps its exact value but gets no width', () => {
  const [paid, , , unused] = donorBarSegments({
    ...flow,
    claimedRlusd: 0.01,
    remainingRlusd: 9999,
  });

  expect(paid).toEqual({ from: 0, key: 'paid', percent: 0, value: 0.01 });
  expect(unused!.percent).toBe(100);
});

test('returned cannot exceed Remaining, so a stale flow never makes the last segment negative', () => {
  const segments = donorBarSegments({ ...flow, reclaimedRlusd: 90, remainingRlusd: 30 });

  expect(segments.map(({ value }) => value)).toEqual([0, 0, 30, 0]);
});

test('each segment starts where the one before it ends', () => {
  const segments = donorBarSegments({
    claimedRlusd: 40,
    escrowedRlusd: 10,
    reclaimedRlusd: 5,
    remainingRlusd: 50,
  });

  expect(segments.map(({ from }) => from)).toEqual([0, 40, 50, 55]);
  expect(segments.at(-1)!.from + segments.at(-1)!.percent).toBe(100);
});
