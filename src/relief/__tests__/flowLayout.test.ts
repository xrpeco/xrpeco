import { expect, test } from 'vite-plus/test';
import {
  buildFlowLayout,
  FLOW_NODE_H,
  flowNodeY,
  flowPill,
  flowStrokeWidth,
} from '../flowLayout.ts';

test('nodes in a column are spaced evenly, stay in order and never overlap', () => {
  const ys = [0, 1, 2].map((i) => flowNodeY(i, 3, 260));

  expect(ys[1]! - ys[0]!).toBeCloseTo(ys[2]! - ys[1]!);
  expect(ys[1]! - ys[0]!).toBeGreaterThanOrEqual(FLOW_NODE_H);
});

test('stroke width grows linearly with the amount, from 2.5 to 18 at the largest', () => {
  expect(flowStrokeWidth(0, 100)).toBe(2.5);
  expect(flowStrokeWidth(100, 100)).toBe(18);
  expect(flowStrokeWidth(50, 100)).toBe((2.5 + 18) / 2);
});

test('a pill keeps a minimum width, grows with its label and is centred on its midpoint', () => {
  const short = flowPill('1 RLUSD', 100, 50);
  const long = flowPill('1234567890 RLUSD', 100, 50);

  expect(flowPill('1', 100, 50).width).toBe(short.width);
  expect(long.width).toBeGreaterThan(short.width);
  expect(long.x + long.width / 2).toBe(100);
  expect(short.x + short.width / 2).toBe(100);
});

test('grants between the same donor and household aggregate into one link, in rule RLUSD', () => {
  const layout = buildFlowLayout(
    [{ id: 'national' }],
    [
      {
        donorId: 'national',
        donorTitle: 'National',
        householdId: 'h1',
        householdName: 'Household 1',
        lockedRlusd: 0.001,
        memo: null,
        status: 'escrowed',
      },
      {
        donorId: 'national',
        donorTitle: 'National',
        householdId: 'h1',
        householdName: 'Household 1',
        lockedRlusd: 0.0005,
        memo: null,
        status: 'claimed',
      },
    ],
    ['escrowed', 'claimed'],
  );

  expect(layout.leftLinks).toHaveLength(1);
  expect(layout.leftLinks[0].amount).toBe(15);
  expect(layout.rightLinks).toHaveLength(2);
  expect(layout.householdTotals.get('h1')).toBe(15);
  expect(layout.maxAmount).toBe(15);
});

test('an empty layout keeps the minimum height and a maxAmount of 1', () => {
  const layout = buildFlowLayout([], [], []);

  expect(layout.height).toBe(260);
  expect(layout.maxAmount).toBe(1);
  expect(layout.leftLinks).toEqual([]);
});
