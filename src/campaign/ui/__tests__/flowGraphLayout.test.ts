import { expect, test } from 'vite-plus/test';
import {
  edgeGeometry,
  edgePath,
  edgeStrokeWidth,
  edgeTitle,
  largestDrops,
  layoutTraceGraph,
  NODE_H,
  NODE_W,
  sumDrops,
} from '../flowGraphLayout.ts';

const node = (id: string, level: number) => ({ expanded: false, id, level });

// Donors sit at level -1, the box at 0, each hop one column further right.
test('columns follow the levels left to right, rows stack in input order, and every node fits', () => {
  const layout = layoutTraceGraph([node('d1', -1), node('d2', -1), node('box', 0), node('p', 1)]);
  const at = (id: string) => layout.positions.get(id)!;

  expect(layout.levels).toEqual([-1, 0, 1]);
  expect(at('box').x - at('d1').x).toBe(at('p').x - at('box').x);
  expect(at('box').x - at('d1').x).toBeGreaterThan(NODE_W);
  expect(at('d1').x).toBe(at('d2').x);
  expect(at('d2').y).toBeGreaterThanOrEqual(at('d1').y + NODE_H);
  expect([at('d1').y, at('box').y, at('p').y]).toEqual([at('d1').y, at('d1').y, at('d1').y]);
  for (const id of ['d1', 'd2', 'box', 'p']) {
    expect(at(id).x + NODE_W).toBeLessThanOrEqual(layout.width);
    expect(at(id).y + NODE_H).toBeLessThanOrEqual(layout.height);
  }
});

test('the widest edge is the largest payment, never below one drop, and totals add only the kept edges', () => {
  const edges = [
    { count: 1, drops: 5n, from: 'a', to: 'box' },
    { count: 2, drops: 20n, from: 'b', to: 'box' },
    { count: 1, drops: 7n, from: 'box', to: 'p' },
  ];

  expect(largestDrops(edges)).toBe(20n);
  expect(largestDrops([])).toBe(1n);
  expect(sumDrops(edges, (edge) => edge.to === 'box')).toBe(25n);
  expect(sumDrops(edges, (edge) => edge.from === 'box')).toBe(7n);
});

test('stroke width grows with the square root of the amount, from 2 to 14', () => {
  expect(edgeStrokeWidth(0n, 100n)).toBe(2);
  expect(edgeStrokeWidth(25n, 100n)).toBe(8);
  expect(edgeStrokeWidth(100n, 100n)).toBe(14);
});

test('an edge runs from the right side of one node to the left of the next, at mid-height, bending at least 40px', () => {
  const from = { x: 0, y: 0 };
  const to = { x: 200, y: 60 };
  const geometry = edgeGeometry(from, to);

  expect(geometry.x1).toBe(from.x + NODE_W);
  expect(geometry.x2).toBeGreaterThan(geometry.x1);
  expect(geometry.x2).toBeLessThanOrEqual(to.x);
  expect([geometry.y1, geometry.y2]).toEqual([from.y + NODE_H / 2, to.y + NODE_H / 2]);
  expect(geometry.bend).toBeGreaterThanOrEqual(40);
  expect(edgePath(geometry)).toMatch(
    new RegExp(`^M${geometry.x1} ${geometry.y1}C.* ${geometry.x2} ${geometry.y2}$`),
  );
});

test('the title names an "others" node with an ellipsis', () => {
  expect(edgeTitle({ count: 3, drops: 1n, from: 'others:in:r1', to: 'rBox' }, '1.5')).toBe(
    '… → rBox: 1.5 XRP (3)',
  );
});
