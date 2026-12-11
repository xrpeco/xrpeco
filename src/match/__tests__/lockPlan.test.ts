import { expect, test } from 'vite-plus/test';
import { batchSizes, cancelAfterMs, DAY_MS } from '../lockPlan.ts';

const now = Date.UTC(2026, 0, 1);

test('a box deadline more than a day away is the cancel time', () => {
  expect(cancelAfterMs(now + 2 * DAY_MS, 30, now)).toBe(now + 2 * DAY_MS);
});

test('a box deadline within a day gives way to the sponsor day count', () => {
  expect(cancelAfterMs(now + DAY_MS / 2, 30, now)).toBe(now + 30 * DAY_MS);
});

test('no box deadline uses the sponsor day count', () => {
  expect(cancelAfterMs(null, 7, now)).toBe(now + 7 * DAY_MS);
});

test('units split into batches of the maximum with a short last batch', () => {
  expect(batchSizes(20, 8)).toEqual([8, 8, 4]);
  expect(batchSizes(8, 8)).toEqual([8]);
  expect(batchSizes(0, 8)).toEqual([]);
});
