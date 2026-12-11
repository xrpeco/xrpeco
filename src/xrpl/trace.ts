import { type Flow, moneyTrail } from './ledger.ts';

// Per node and direction; the rest fold into one "others" node so a busy account stays readable.
const TOP_EDGES = 6;

export type TraceNode = {
  /** Set only on an "others" node: how many accounts it stands for. */
  accounts?: number;
  expanded: boolean;
  id: string;
  /** Column: donors -1, the box 0, then one more per hop. */
  level: number;
};

export type TraceEdge = { count: number; drops: bigint; from: string; to: string };

type TraceGraph = { edges: Array<TraceEdge>; nodes: Array<TraceNode> };

const othersId = (account: string, direction: Flow['direction']) =>
  `others:${direction}:${account}`;

export const isOthers = (id: string) => id.startsWith('others:');

// `keep` (the visitor's own account) always gets its own node, however small its gift.
const largest = (
  account: string,
  flows: ReadonlyArray<Flow>,
  direction: Flow['direction'],
  keep?: string,
) => {
  const sorted = moneyTrail(
    flows.filter((flow) => flow.counterparty !== account),
    direction,
  );

  const top = sorted.filter((stop, index) => index < TOP_EDGES || stop.counterparty === keep);
  const shown = new Set(top);
  const rest = sorted.filter((stop) => !shown.has(stop));

  return {
    others:
      rest.length === 0
        ? null
        : {
            accounts: rest.length,
            count: rest.reduce((sum, stop) => sum + stop.count, 0),
            drops: rest.reduce((sum, stop) => sum + stop.drops, 0n),
          },
    top,
  };
};

const addSide = (
  graph: TraceGraph,
  account: string,
  flows: ReadonlyArray<Flow>,
  direction: Flow['direction'],
  level: number,
  keep?: string,
): TraceGraph => {
  const { others, top } = largest(account, flows, direction, keep);
  const nodes = [...graph.nodes];
  const edges = [...graph.edges];

  const link = (counterparty: string): Pick<TraceEdge, 'from' | 'to'> =>
    direction === 'in' ? { from: counterparty, to: account } : { from: account, to: counterparty };

  for (const stop of top) {
    const ends = link(stop.counterparty);

    // The same account seen twice keeps its first column; cycles become edges back to it instead of new nodes.
    if (!nodes.some((node) => node.id === stop.counterparty)) {
      nodes.push({ expanded: false, id: stop.counterparty, level });
    }

    // The same payments read again from the other account's history must not be counted twice.
    if (!edges.some((edge) => edge.from === ends.from && edge.to === ends.to)) {
      edges.push({ ...ends, count: stop.count, drops: stop.drops });
    }
  }

  if (others) {
    const id = othersId(account, direction);

    nodes.push({ accounts: others.accounts, expanded: true, id, level });
    edges.push({ ...link(id), count: others.count, drops: others.drops });
  }

  return { edges, nodes };
};

/** The box in the middle, donors to its left and recipients to its right; `keep` is a donor never folded into others. */
export const rootGraph = (box: string, flows: ReadonlyArray<Flow>, keep?: string): TraceGraph =>
  addSide(
    addSide(
      { edges: [], nodes: [{ expanded: true, id: box, level: 0 }] },
      box,
      flows,
      'in',
      -1,
      keep,
    ),
    box,
    flows,
    'out',
    1,
  );

/** One more hop: where `id` sent its money, read from its own history. Expanded nodes are left as they are. */
export const expandNode = (
  graph: TraceGraph,
  id: string,
  flows: ReadonlyArray<Flow>,
): TraceGraph => {
  const node = graph.nodes.find((candidate) => candidate.id === id);

  if (!node || node.expanded) {
    return graph;
  }

  const marked = {
    ...graph,
    nodes: graph.nodes.map((candidate) =>
      candidate.id === id ? { ...candidate, expanded: true } : candidate,
    ),
  };

  return addSide(marked, id, flows, 'out', node.level + 1);
};
