import { fbs } from 'fbtee';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { useId, useMemo, useState } from 'react';
import ErrorText from '../../ui/ErrorText.tsx';
import { readAccountTx, toFlows, type Flow } from '../../xrpl/ledger.ts';
import {
  explorerAccount,
  formatXrp,
  shortAddress,
  useClient,
  useNetwork,
} from '../../xrpl/network.ts';
import {
  expandNode,
  isOthers,
  rootGraph,
  type TraceEdge,
  type TraceNode,
} from '../../xrpl/trace.ts';
import {
  edgeClassName,
  edgeGeometry,
  edgeLabelWidth,
  edgePath,
  edgeStrokeWidth,
  edgeTitle,
  largestDrops,
  layoutTraceGraph,
  NODE_H,
  NODE_W,
  PAD,
  type GraphLayout,
  type Point,
  sumDrops,
  COLUMN,
} from './flowGraphLayout.ts';

// Each hop reads another account's history; two pages (400 entries) keeps a click fast.
const EXPAND_PAGES = 2;

const ColumnTitle = ({ level }: { level: number }) =>
  level < 0 ? (
    <fbt desc="Flow graph: donors column">Donors</fbt>
  ) : level === 0 ? (
    <fbt desc="Flow graph: box column">This box</fbt>
  ) : level === 1 ? (
    <fbt desc="Flow graph: recipients column">Paid to</fbt>
  ) : (
    <fbt desc="Flow graph: later hop column">
      Hop <fbt:param name="hop">{level}</fbt:param>
    </fbt>
  );

const NodeName = ({ node }: { node: TraceNode }) =>
  node.accounts === undefined ? (
    <>{shortAddress(node.id)}</>
  ) : (
    <fbt desc="Flow graph: aggregated smaller accounts">
      <fbt:param name="count">{node.accounts}</fbt:param> others
    </fbt>
  );

const EdgeRow = ({
  edge,
  incoming,
  onSelect,
}: {
  edge: TraceEdge;
  incoming: boolean;
  onSelect: (id: string) => void;
}) => {
  const other = incoming ? edge.from : edge.to;

  return (
    <li className="list-row items-center rounded-field px-1.5 py-2 transition-colors hover:bg-base-200/60">
      {incoming ? (
        <ArrowLeft
          aria-label={fbs('From', 'Flow graph: money came from this account')}
          className="size-4 text-base-content/70"
        />
      ) : (
        <ArrowRight
          aria-label={fbs('To', 'Flow graph: money went to this account')}
          className="size-4 text-base-content/70"
        />
      )}
      <button
        className="link truncate text-left font-mono text-xs link-hover"
        onClick={() => onSelect(other)}
        type="button"
      >
        {isOthers(other) ? '…' : shortAddress(other)}
      </button>
      <span className="text-right text-xs tabular-nums">
        <fbt desc="Flow graph: XRP total and number of payments along one money path">
          <fbt:param name="xrp">{formatXrp(edge.drops)}</fbt:param> XRP ·{' '}
          <fbt:plural count={edge.count} many="payments" showCount="yes">
            payment
          </fbt:plural>
        </fbt>
      </span>
    </li>
  );
};

const FlowStats = ({
  accounts,
  paths,
  totalIn,
  totalOut,
}: {
  accounts: number;
  paths: number;
  totalIn: bigint;
  totalOut: bigint;
}) => (
  <div className="stats w-full stats-vertical border border-base-300 bg-base-100 shadow-xs sm:stats-horizontal">
    <div className="stat px-4 py-3">
      <div className="stat-title text-xs">
        <fbt desc="Flow graph: total donated into the box within the shown graph">
          Donations in (shown range)
        </fbt>
      </div>
      <div className="stat-value font-mono text-lg text-secondary tabular-nums">
        {formatXrp(totalIn)} XRP
      </div>
    </div>
    <div className="stat px-4 py-3">
      <div className="stat-title text-xs">
        <fbt desc="Flow graph: total spent out of the box within the shown graph">
          Spending out (shown range)
        </fbt>
      </div>
      <div className="stat-value font-mono text-lg text-primary tabular-nums">
        {formatXrp(totalOut)} XRP
      </div>
    </div>
    <div className="stat px-4 py-3">
      <div className="stat-title text-xs">
        <fbt desc="Flow graph: count of accounts and money paths drawn">
          Accounts traced / paths
        </fbt>
      </div>
      <div className="stat-value font-mono text-lg tabular-nums">
        <fbt desc="Flow graph: number of accounts and money paths drawn">
          <fbt:param name="accounts">{accounts}</fbt:param> accounts ·{' '}
          <fbt:param name="paths">{paths}</fbt:param> paths
        </fbt>
      </div>
    </div>
  </div>
);

const FlowLegend = () => (
  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-base-content/75">
    <p>
      <fbt desc="Flow graph: how to use">
        Arrows point the way the money moved. Select an account to follow where it sent the money
        next.
      </fbt>
    </p>
    <div className="flex flex-wrap items-center gap-3">
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="inline-block h-1 w-5 rounded bg-secondary" />
        <fbt desc="Flow graph legend: colour of incoming donation lines">Donations (in)</fbt>
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span aria-hidden className="inline-block h-1 w-5 rounded bg-primary" />
        <fbt desc="Flow graph legend: colour of outgoing spending lines">Spending (out)</fbt>
      </span>
      <span className="text-[11px] text-base-content/70">
        <fbt desc="Flow graph legend: line width meaning">Line width = amount</fbt>
      </span>
    </div>
  </div>
);

const FlowEdges = ({
  account,
  edges,
  largest,
  markers,
  node,
  positions,
}: {
  account: string;
  edges: ReadonlyArray<TraceEdge>;
  largest: bigint;
  markers: string;
  node: TraceNode | undefined;
  positions: GraphLayout['positions'];
}) =>
  edges.map((edge) => {
    const from = positions.get(edge.from);
    const to = positions.get(edge.to);

    if (!from || !to) {
      return null;
    }

    const geometry = edgeGeometry(from, to);
    const incoming = edge.to === account;
    const touchesSelected = !node || edge.from === node.id || edge.to === node.id;
    const xrp = formatXrp(edge.drops);
    const labelWidth = edgeLabelWidth(xrp.length);

    return (
      <g key={`${edge.from}>${edge.to}`}>
        <title>{edgeTitle(edge, xrp)}</title>
        <path
          className={edgeClassName(incoming, touchesSelected)}
          d={edgePath(geometry)}
          markerEnd={`url(#${markers}-${incoming ? 'in' : 'out'})`}
          strokeDasharray={touchesSelected ? '8 6' : undefined}
          strokeWidth={edgeStrokeWidth(edge.drops, largest)}
        />
        <rect
          className="fill-base-100/90 stroke-base-300/70"
          height={16}
          rx={4}
          strokeWidth={0.75}
          width={labelWidth}
          x={geometry.labelX - labelWidth / 2}
          y={geometry.labelY - 14}
        />
        <text
          className="fill-base-content font-mono text-[10px] font-semibold tabular-nums"
          textAnchor="middle"
          x={geometry.labelX}
          y={geometry.labelY - 3}
        >
          {xrp}
        </text>
      </g>
    );
  });

const FlowNodes = ({
  activate,
  nodes,
  pending,
  positions,
  selectedId,
}: {
  activate: (target: TraceNode) => void;
  nodes: ReadonlyArray<TraceNode>;
  pending: string | null;
  positions: GraphLayout['positions'];
  selectedId: string | undefined;
}) =>
  nodes.map((candidate) => {
    const position: Point | undefined = positions.get(candidate.id);

    if (!position) {
      return null;
    }

    const isSelected = candidate.id === selectedId;

    return (
      <g
        aria-busy={pending === candidate.id}
        aria-pressed={isSelected}
        className="group cursor-pointer outline-none focus-visible:[&>rect]:stroke-accent"
        key={candidate.id}
        onClick={() => activate(candidate)}
        onKeyDown={(event) => {
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            activate(candidate);
          }
        }}
        role="button"
        tabIndex={0}
        transform={`translate(${position.x} ${position.y})`}
      >
        <title>
          {candidate.accounts === undefined ? candidate.id : <NodeName node={candidate} />}
        </title>
        <rect
          className={
            isSelected
              ? 'fill-base-100 stroke-primary transition-colors'
              : 'fill-base-200 stroke-base-300 transition-colors group-hover:fill-base-100 group-hover:stroke-primary/60'
          }
          height={NODE_H}
          rx={8}
          strokeWidth={2}
          width={NODE_W}
        />
        <text className="fill-base-content font-mono text-xs" x={10} y={18}>
          <NodeName node={candidate} />
        </text>
        <text className="fill-base-content/70 text-[10px]" x={10} y={34}>
          {pending === candidate.id ? (
            <fbt desc="Flow graph: node is loading">Reading…</fbt>
          ) : candidate.expanded ? null : (
            <fbt desc="Flow graph: node can be followed">Follow →</fbt>
          )}
        </text>
      </g>
    );
  });

const FlowDetails = ({
  edges,
  node,
  onSelect,
  pending,
}: {
  edges: ReadonlyArray<TraceEdge>;
  node: TraceNode;
  onSelect: (id: string) => void;
  pending: string | null;
}) => {
  const preset = useNetwork();

  return (
    <aside
      aria-live="polite"
      className="flex min-w-0 flex-col gap-2.5 rounded-box border border-base-300 bg-base-100 p-4 shadow-sm"
    >
      <div className="flex items-center justify-between gap-2">
        <span className="badge badge-soft badge-xs badge-primary">
          <fbt desc="Flow graph: badge over the details of the selected account">
            Selected account
          </fbt>
        </span>
        {pending === node.id ? (
          <span aria-hidden className="loading loading-xs loading-spinner" />
        ) : null}
      </div>
      <h3 className="font-mono text-xs font-semibold break-all text-base-content">
        {node.accounts === undefined ? node.id : <NodeName node={node} />}
      </h3>
      {node.accounts === undefined ? (
        <a
          className="w-fit link text-xs link-primary"
          href={explorerAccount(preset, node.id)}
          rel="noreferrer"
          target="_blank"
        >
          <fbt desc="Flow graph: open account in explorer">Open in explorer</fbt> ↗
        </a>
      ) : (
        <p className="text-xs text-base-content/70">
          <fbt desc="Flow graph: others explanation">
            Smaller accounts combined so the graph stays readable. The full list is in Every
            transaction.
          </fbt>
        </p>
      )}
      <ul className="list divide-y divide-base-200">
        {edges.flatMap((edge) =>
          edge.to === node.id
            ? [<EdgeRow edge={edge} incoming key={`in${edge.from}`} onSelect={onSelect} />]
            : edge.from === node.id
              ? [<EdgeRow edge={edge} incoming={false} key={`out${edge.to}`} onSelect={onSelect} />]
              : [],
        )}
      </ul>
    </aside>
  );
};

/**
 * Follows the box's money across accounts: donors → box → recipients, one more hop per selected account.
 * `highlight` (a donor account, e.g. the visitor's) keeps its own node and starts selected.
 */
export default function FlowGraph({
  account,
  flows,
  highlight,
}: {
  account: string;
  flows: ReadonlyArray<Flow>;
  highlight?: string;
}) {
  const client = useClient();
  const markers = useId();
  // Expansions are kept apart from the box's flows, so a ledger reload rebuilds the graph without losing them.
  const [hops, setHops] = useState<ReadonlyArray<readonly [string, ReadonlyArray<Flow>]>>([]);
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const graph = useMemo(
    () =>
      hops.reduce(
        (current, [id, hopFlows]) => expandNode(current, id, hopFlows),
        rootGraph(account, flows, highlight),
      ),
    [account, flows, highlight, hops],
  );

  if (graph.edges.length === 0) {
    return (
      <p className="text-sm text-base-content/70">
        <fbt desc="Flow graph: empty; the payment that opened the account and escrows are not drawn">
          No gifts or payouts to draw yet.
        </fbt>
      </p>
    );
  }

  const layout = layoutTraceGraph(graph.nodes);
  const largest = largestDrops(graph.edges);
  const current = selected ?? highlight ?? account;
  const node = graph.nodes.find((candidate) => candidate.id === current) ?? graph.nodes[0];

  // A promise, not try/finally: the React Compiler cannot compile a component that holds a `finally`.
  const activate = (target: TraceNode) => {
    setSelected(target.id);

    if (target.expanded || pending !== null) {
      return;
    }

    setPending(target.id);
    setError(null);

    void readAccountTx(client, target.id, EXPAND_PAGES)
      .then(
        (entries) => setHops((current) => [...current, [target.id, toFlows(target.id, entries)]]),
        (error_: unknown) => setError(error_ instanceof Error ? error_.message : String(error_)),
      )
      .finally(() => setPending(null));
  };

  const totalIn = sumDrops(graph.edges, (edge) => edge.to === account);
  const totalOut = sumDrops(graph.edges, (edge) => edge.from === account);

  return (
    <div className="flex flex-col gap-4">
      <FlowStats
        accounts={graph.nodes.length}
        paths={graph.edges.length}
        totalIn={totalIn}
        totalOut={totalOut}
      />

      <FlowLegend />

      {/* `grid-cols-1` is minmax(0, 1fr): without it the implicit column takes the SVG's width and widens the page. */}
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-2">
          <div
            aria-label={fbs(
              'Scrollable area',
              'Scroll region label: a wide table or row that scrolls sideways',
            )}
            className="max-h-[34rem] overflow-auto rounded-box border border-base-300 bg-base-100 p-2 shadow-inner"
            role="region"
            tabIndex={0}
          >
            <svg className="block" height={layout.height} width={layout.width}>
              <defs>
                <marker
                  id={`${markers}-in`}
                  markerHeight="6"
                  markerWidth="6"
                  orient="auto"
                  refX="5"
                  refY="3"
                >
                  <path className="fill-secondary" d="M0 0 6 3 0 6Z" />
                </marker>
                <marker
                  id={`${markers}-out`}
                  markerHeight="6"
                  markerWidth="6"
                  orient="auto"
                  refX="5"
                  refY="3"
                >
                  <path className="fill-primary" d="M0 0 6 3 0 6Z" />
                </marker>
              </defs>

              {layout.levels.map((level) => (
                <text
                  className="fill-base-content/70 text-xs"
                  key={level}
                  x={PAD + (level - layout.first) * COLUMN}
                  y={PAD + 12}
                >
                  <ColumnTitle level={level} />
                </text>
              ))}

              <FlowEdges
                account={account}
                edges={graph.edges}
                largest={largest}
                markers={markers}
                node={node}
                positions={layout.positions}
              />

              <FlowNodes
                activate={activate}
                nodes={graph.nodes}
                pending={pending}
                positions={layout.positions}
                selectedId={node?.id}
              />
            </svg>
          </div>
          <ErrorText error={error} />
        </div>

        {node ? (
          <FlowDetails edges={graph.edges} node={node} onSelect={setSelected} pending={pending} />
        ) : null}
      </div>
    </div>
  );
}
