import { isOthers, type TraceEdge, type TraceNode } from '../../xrpl/trace.ts';

export const COLUMN = 200;
export const NODE_W = 148;
export const NODE_H = 44;
const ROW = 60;
export const PAD = 16;
const HEADER = 28;

export type Point = { x: number; y: number };

export type GraphLayout = {
  first: number;
  height: number;
  levels: Array<number>;
  positions: Map<string, Point>;
  width: number;
};

/** Columns follow the node levels; rows stack the nodes of one column top to bottom in input order. */
export function layoutTraceGraph(nodes: ReadonlyArray<TraceNode>): GraphLayout {
  const levels = [...new Set(nodes.map((node) => node.level))].toSorted((a, b) => a - b);
  const first = levels[0] ?? 0;
  const rows = new Map<number, number>();
  const positions = new Map<string, Point>();

  for (const node of nodes) {
    const row = rows.get(node.level) ?? 0;

    rows.set(node.level, row + 1);
    positions.set(node.id, {
      x: PAD + (node.level - first) * COLUMN,
      y: PAD + HEADER + row * ROW,
    });
  }

  return {
    first,
    height: PAD * 2 + HEADER + Math.max(...rows.values()) * ROW,
    levels,
    positions,
    width: PAD * 2 + (levels.length - 1) * COLUMN + NODE_W,
  };
}

export function largestDrops(edges: ReadonlyArray<TraceEdge>): bigint {
  return edges.reduce((max, edge) => (edge.drops > max ? edge.drops : max), 1n);
}

export function sumDrops(edges: ReadonlyArray<TraceEdge>, keep: (edge: TraceEdge) => boolean) {
  return edges.filter(keep).reduce((sum, edge) => sum + edge.drops, 0n);
}

/** Square-root scale, so a large payment is wider without swamping the small ones. */
export function edgeStrokeWidth(drops: bigint, largest: bigint): number {
  return 2 + 12 * Math.sqrt(Number(drops) / Number(largest));
}

export function edgeGeometry(from: Point, to: Point) {
  const x1 = from.x + NODE_W;
  const y1 = from.y + NODE_H / 2;
  const x2 = to.x - 2;
  const y2 = to.y + NODE_H / 2;

  return {
    bend: Math.max(40, Math.abs(x2 - x1) / 2),
    labelX: (x1 + x2) / 2,
    labelY: (y1 + y2) / 2,
    x1,
    x2,
    y1,
    y2,
  };
}

export function edgePath(geometry: ReturnType<typeof edgeGeometry>): string {
  const { bend, x1, x2, y1, y2 } = geometry;

  return `M${x1} ${y1}C${x1 + bend} ${y1} ${x2 - bend} ${y2} ${x2} ${y2}`;
}

/** Wide enough for the amount text, never narrower than 44px. */
export function edgeLabelWidth(textLength: number): number {
  return Math.max(44, textLength * 7 + 12);
}

const nodeLabel = (id: string) => (isOthers(id) ? '…' : id);

export function edgeTitle(edge: TraceEdge, xrp: string): string {
  return `${nodeLabel(edge.from)} → ${nodeLabel(edge.to)}: ${xrp} XRP (${edge.count})`;
}

/** Edges that touch the selected account stay bright and dashed; the rest fade. */
export function edgeClassName(incoming: boolean, touchesSelected: boolean): string {
  if (incoming) {
    return touchesSelected
      ? 'fill-none stroke-secondary opacity-90 transition-opacity hover:opacity-100'
      : 'fill-none stroke-secondary opacity-22 transition-opacity hover:opacity-80';
  }

  return touchesSelected
    ? 'fill-none stroke-primary opacity-90 transition-opacity hover:opacity-100'
    : 'fill-none stroke-primary opacity-22 transition-opacity hover:opacity-80';
}
