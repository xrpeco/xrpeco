import { fbs } from 'fbtee';
import {
  type Dispatch,
  type ReactNode,
  type SetStateAction,
  useId,
  useMemo,
  useState,
} from 'react';
import cx from '../../lib/cx.tsx';
import type { LedgerGrant } from '../engine.ts';
import {
  buildFlowLayout,
  FLOW_COL_X,
  FLOW_NODE_H,
  FLOW_NODE_W,
  flowBezier,
  flowPill,
  flowStrokeWidth,
  type FlowLayout,
} from '../flowLayout.ts';
import type { DonorLayer } from '../types.ts';

const W = 860;

const STATUS_NODES = [
  {
    colorClass: 'stroke-success',
    fillClass: 'fill-success/15 stroke-success',
    id: 'claimed',
    label: () =>
      fbs('Paid out (EscrowFinish)', 'Relief flow: status of an escrow the household claimed'),
  },
  {
    colorClass: 'stroke-primary',
    fillClass: 'fill-primary/15 stroke-primary',
    id: 'escrowed',
    label: () =>
      fbs('Held until deadline (Escrow)', 'Relief flow: status of an escrow still locked'),
  },
  {
    colorClass: 'stroke-warning',
    fillClass: 'fill-warning/15 stroke-warning',
    id: 'expired_ready',
    label: () =>
      fbs('Expired, awaiting return', 'Relief flow: status of an expired escrow not yet cancelled'),
  },
  {
    colorClass: 'stroke-neutral',
    fillClass: 'fill-neutral/15 stroke-neutral',
    id: 'reclaimed',
    label: () =>
      fbs('Returned (EscrowCancel)', 'Relief flow: status of an escrow returned to the donor'),
  },
] as const;

type FlowLinkProps = {
  d: string;
  hovered: boolean;
  linkKey: string;
  opacity: number;
  pathClass: string;
  pill: ReturnType<typeof flowPill>;
  setHoveredKey: Dispatch<SetStateAction<string | null>>;
  strokeWidth: number;
  title: string;
};

/**
 * Hovering, focusing or clicking a link highlights it; clicking the same link again clears it.
 */
function FlowLink({
  d,
  hovered,
  linkKey,
  opacity,
  pathClass,
  pill,
  setHoveredKey,
  strokeWidth,
  title,
}: FlowLinkProps) {
  const toggle = () => setHoveredKey((cur) => (cur === linkKey ? null : linkKey));

  return (
    <g
      className="cursor-pointer outline-none focus-visible:[&>path]:opacity-100"
      onBlur={() => setHoveredKey((cur) => (cur === linkKey ? null : cur))}
      onClick={toggle}
      onFocus={() => setHoveredKey(linkKey)}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          toggle();
        }
      }}
      onMouseEnter={() => setHoveredKey(linkKey)}
      onMouseLeave={() => setHoveredKey(null)}
      tabIndex={0}
    >
      <title>{title}</title>
      <path
        className={pathClass}
        d={d}
        opacity={opacity}
        strokeDasharray={hovered ? '8 6' : undefined}
        strokeLinecap="round"
        strokeWidth={strokeWidth}
      />
      {hovered ? (
        <>
          <rect
            className="pointer-events-none fill-base-100/95 stroke-base-300"
            height={18}
            rx={4}
            strokeWidth={0.75}
            width={pill.width}
            x={pill.x}
            y={pill.y}
          />
          <text
            className="pointer-events-none fill-base-content font-mono text-[11px] font-bold tabular-nums"
            textAnchor="middle"
            x={pill.x + pill.width / 2}
            y={pill.textY}
          >
            {pill.label}
          </text>
        </>
      ) : null}
    </g>
  );
}

/** Widest label a node holds: about 28 Latin characters at 11px; a wide (CJK) character counts as 1.8. */
const NODE_LABEL_UNITS = 28;

/** Shortens a node label to the node's width without leaving an unclosed parenthesis or bracket before the ellipsis. */
const trimNodeLabel = (text: string) => {
  let used = 0;
  let end = 0;

  for (const char of text) {
    used += char.charCodeAt(0) > 0x2e_7f ? 1.8 : 1;

    if (used > NODE_LABEL_UNITS) {
      return `${text
        .slice(0, end - 1)
        .replace(/[\s（(「『【・]+$/u, '')
        .trimEnd()}…`;
    }

    end += char.length;
  }

  return text;
};

function NodeBox({
  clipId,
  detail,
  detailClass,
  fullTitle,
  label,
  rectClass,
  x,
  y,
}: {
  clipId: string;
  detail: ReactNode;
  detailClass: string;
  fullTitle?: string;
  label: ReactNode;
  rectClass: string;
  x: number;
  y: number;
}) {
  return (
    <g>
      {fullTitle ? <title>{fullTitle}</title> : null}
      <clipPath id={clipId}>
        <rect height={FLOW_NODE_H - 6} width={FLOW_NODE_W - 16} x={x + 8} y={y + 3} />
      </clipPath>
      <rect className={rectClass} height={FLOW_NODE_H} rx={10} width={FLOW_NODE_W} x={x} y={y} />
      <g clipPath={`url(#${clipId})`}>
        <text className="fill-base-content text-[11px] font-semibold" x={x + 10} y={y + 18}>
          {label}
        </text>
        <text className={detailClass} x={x + 10} y={y + 34}>
          {detail}
        </text>
      </g>
    </g>
  );
}

/** Money flow from donors through households to ledger outcomes; stroke width scales with the RLUSD amount. */
export default function ReliefFlowDiagram({
  donors,
  grants,
}: {
  donors: ReadonlyArray<DonorLayer>;
  grants: ReadonlyArray<LedgerGrant>;
}) {
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const clipPrefix = useId();

  const layout: FlowLayout = useMemo(
    () =>
      buildFlowLayout(
        donors,
        grants,
        STATUS_NODES.map((s) => s.id),
      ),
    [donors, grants],
  );

  const isActive = (key: string) => hoveredKey === null || hoveredKey === key;

  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-base-content/75">
        <span>
          <fbt desc="Relief flow: legend explaining line width and hover">
            Line width = RLUSD amount (hover to highlight a path and its amount)
          </fbt>
        </span>
        <span className="font-mono">
          <fbt desc="Relief flow: the three columns of the diagram, left to right">
            Donors → households → ledger status
          </fbt>
        </span>
      </div>
      {/* No tabIndex on the scroller: the links inside are focusable, so the keyboard already scrolls it. A `role="img"`
          svg would hide those focusable links from screen readers, so the svg is a group. */}
      <div
        aria-label={fbs(
          'Scrollable area',
          'Scroll region label: a wide table or row that scrolls sideways',
        )}
        className="overflow-x-auto rounded-box border border-base-300 bg-base-100 p-2"
        role="region"
      >
        <svg
          aria-label={fbs(
            'RLUSD money flow from donor layers',
            'Relief flow: accessible name of the diagram',
          )}
          className="block h-auto w-full min-w-[720px]"
          role="group"
          viewBox={`0 0 ${W} ${layout.height}`}
        >
          <text className="fill-base-content/75 text-xs font-semibold" x={FLOW_COL_X[0]} y={22}>
            <fbt desc="Relief flow: first column heading">1. Donor layers</fbt>
          </text>
          <text className="fill-base-content/75 text-xs font-semibold" x={FLOW_COL_X[1]} y={22}>
            <fbt desc="Relief flow: second column heading">2. Households</fbt>
          </text>
          <text className="fill-base-content/75 text-xs font-semibold" x={FLOW_COL_X[2]} y={22}>
            <fbt desc="Relief flow: third column heading">3. Ledger status</fbt>
          </text>

          {layout.leftLinks.map((link) => {
            const y1 = (layout.donorY.get(link.donorId) ?? 0) + FLOW_NODE_H / 2;
            const y2 = (layout.householdY.get(link.householdId) ?? 0) + FLOW_NODE_H / 2;
            const midX = (FLOW_COL_X[0] + FLOW_NODE_W + FLOW_COL_X[1]) / 2;

            return (
              <FlowLink
                d={flowBezier(FLOW_COL_X[0] + FLOW_NODE_W, y1, FLOW_COL_X[1], y2)}
                hovered={hoveredKey === link.key}
                key={link.key}
                linkKey={link.key}
                opacity={isActive(link.key) ? 0.72 : 0.14}
                pathClass="fill-none stroke-primary transition-opacity"
                pill={flowPill(`${link.amount} RLUSD`, midX, (y1 + y2) / 2)}
                setHoveredKey={setHoveredKey}
                strokeWidth={flowStrokeWidth(link.amount, layout.maxAmount)}
                title={`${link.donorTitle} → ${link.householdName}: ${link.amount} RLUSD`}
              />
            );
          })}

          {layout.rightLinks.map((link) => {
            const y1 = (layout.householdY.get(link.householdId) ?? 0) + FLOW_NODE_H / 2;
            const y2 = (layout.statusY.get(link.status) ?? 0) + FLOW_NODE_H / 2;
            const statusMeta = STATUS_NODES.find((s) => s.id === link.status) ?? STATUS_NODES[0];
            const midX = (FLOW_COL_X[1] + FLOW_NODE_W + FLOW_COL_X[2]) / 2;

            return (
              <FlowLink
                d={flowBezier(FLOW_COL_X[1] + FLOW_NODE_W, y1, FLOW_COL_X[2], y2)}
                hovered={hoveredKey === link.key}
                key={link.key}
                linkKey={link.key}
                opacity={isActive(link.key) ? 0.78 : 0.14}
                pathClass={cx('fill-none transition-opacity', statusMeta.colorClass)}
                pill={flowPill(`${link.amount} RLUSD`, midX, (y1 + y2) / 2)}
                setHoveredKey={setHoveredKey}
                strokeWidth={flowStrokeWidth(link.amount, layout.maxAmount)}
                title={`${link.householdName} → ${statusMeta.label()}: ${link.amount} RLUSD`}
              />
            );
          })}

          {donors.map((donor) => (
            <NodeBox
              clipId={`${clipPrefix}-d-${donor.id}`}
              detail={donor.roleLabel}
              detailClass="fill-base-content/75 font-mono text-[10px]"
              fullTitle={donor.title}
              key={donor.id}
              label={trimNodeLabel(donor.title)}
              rectClass="fill-base-200 stroke-primary/50"
              x={FLOW_COL_X[0]}
              y={layout.donorY.get(donor.id) ?? 0}
            />
          ))}

          {layout.households.map(([householdId, householdName]) => (
            <NodeBox
              clipId={`${clipPrefix}-h-${householdId}`}
              detail={
                <fbt desc="Relief flow: total RLUSD granted to one household">
                  Total{' '}
                  <fbt:param name="total">
                    {(layout.householdTotals.get(householdId) ?? 0).toLocaleString()}
                  </fbt:param>{' '}
                  RLUSD
                </fbt>
              }
              detailClass="fill-primary font-mono text-[10px] font-semibold"
              fullTitle={householdName}
              key={householdId}
              label={trimNodeLabel(householdName)}
              rectClass="fill-base-200 stroke-base-content/25"
              x={FLOW_COL_X[1]}
              y={layout.householdY.get(householdId) ?? 0}
            />
          ))}

          {STATUS_NODES.map((status) => {
            const fullLabel = status.label();

            return (
              <NodeBox
                clipId={`${clipPrefix}-s-${status.id}`}
                detail={`${(layout.statusTotals.get(status.id) ?? 0).toLocaleString()} RLUSD`}
                detailClass="fill-base-content/80 font-mono text-[10px] font-semibold"
                fullTitle={fullLabel}
                key={status.id}
                label={trimNodeLabel(fullLabel)}
                rectClass={status.fillClass}
                x={FLOW_COL_X[2]}
                y={layout.statusY.get(status.id) ?? 0}
              />
            );
          })}
        </svg>
      </div>
    </div>
  );
}
