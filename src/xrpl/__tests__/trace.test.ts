import { expect, test } from 'vite-plus/test';
import { flow } from '../../test/fakes.ts';
import { expandNode, isOthers, rootGraph } from '../trace.ts';

const box = 'rBox';

test('aggregates donors on the left and recipients on the right of the box', () => {
  const graph = rootGraph(box, [
    flow('in', 'rA', 2n),
    flow('in', 'rA', 3n),
    flow('in', 'rB', 1n),
    flow('out', 'rShop', 4n),
  ]);

  expect(graph.edges).toEqual([
    { count: 2, drops: 5n, from: 'rA', to: box },
    { count: 1, drops: 1n, from: 'rB', to: box },
    { count: 1, drops: 4n, from: box, to: 'rShop' },
  ]);
  expect(graph.nodes.map((node) => [node.id, node.level])).toEqual([
    [box, 0],
    ['rA', -1],
    ['rB', -1],
    ['rShop', 1],
  ]);
  expect(graph.nodes[0]?.expanded).toBe(true);
});

test('keeps the six largest edges and folds the rest into one others node', () => {
  const donors = Array.from({ length: 8 }, (_, index) =>
    flow('in', `r${index}`, BigInt(index + 1)),
  );

  const graph = rootGraph(box, donors);
  const others = graph.nodes.find((node) => isOthers(node.id));

  expect(graph.edges.map((edge) => [edge.from, edge.drops])).toEqual([
    ['r7', 8n],
    ['r6', 7n],
    ['r5', 6n],
    ['r4', 5n],
    ['r3', 4n],
    ['r2', 3n],
    [others?.id, 3n],
  ]);
  expect(graph.edges.at(-1)).toMatchObject({ count: 2, to: box });
  expect(others).toMatchObject({ accounts: 2, expanded: true, level: -1 });
});

test('a visitor’s small gift keeps its own node among six bigger donors, so it can be highlighted', () => {
  const donors = Array.from({ length: 7 }, (_, index) =>
    flow('in', `rBig${index}`, 100_000_000n + BigInt(index)),
  );

  const graph = rootGraph(box, [...donors, flow('in', 'rVisitor', 5_000_000n)], 'rVisitor');

  expect(graph.edges.find((edge) => edge.from === 'rVisitor')).toEqual({
    count: 1,
    drops: 5_000_000n,
    from: 'rVisitor',
    to: box,
  });
  expect(graph.nodes.find((node) => isOthers(node.id))).toMatchObject({ accounts: 1 });
});

test('expanding adds the next hop and reuses nodes already on the graph', () => {
  const graph = expandNode(
    rootGraph(box, [flow('in', 'rA', 5n), flow('out', 'rShop', 4n)]),
    'rShop',
    [flow('out', 'rA', 1n), flow('out', 'rFarm', 2n), flow('in', 'rIgnored', 9n)],
  );

  expect(graph.nodes.map((node) => node.id)).toEqual([box, 'rA', 'rShop', 'rFarm']);
  expect(graph.nodes.find((node) => node.id === 'rFarm')?.level).toBe(2);
  expect(graph.nodes.find((node) => node.id === 'rShop')?.expanded).toBe(true);
  expect(graph.edges.slice(2)).toEqual([
    { count: 1, drops: 2n, from: 'rShop', to: 'rFarm' },
    { count: 1, drops: 1n, from: 'rShop', to: 'rA' },
  ]);
});

test('cycles stop: an expanded node is not expanded again and existing edges are not doubled', () => {
  const first = expandNode(rootGraph(box, [flow('in', 'rA', 5n)]), 'rA', [flow('out', box, 5n)]);

  expect(first.edges).toEqual([{ count: 1, drops: 5n, from: 'rA', to: box }]);
  expect(expandNode(first, 'rA', [flow('out', 'rNew', 1n)])).toBe(first);
  expect(expandNode(first, box, [flow('out', 'rNew', 1n)])).toBe(first);
});

test('payments to itself are not edges', () => {
  const graph = expandNode(rootGraph(box, [flow('out', 'rShop', 4n)]), 'rShop', [
    flow('out', 'rShop', 1n),
  ]);

  expect(graph.edges).toHaveLength(1);
});
