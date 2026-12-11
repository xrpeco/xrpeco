import { useLocaleContext } from 'fbtee';
import { useState } from 'react';
import useHydrated from '../../lib/useHydrated.ts';
import { balanceHistory, type Flow, type HistoryPoint } from '../../xrpl/ledger.ts';
import { formatXrp } from '../../xrpl/network.ts';

const WIDTH = 600;
const HEIGHT = 180;
const TOP = 8;

// Same rule as `LedgerTime`: the server and hydration print the UTC date, then the reader's local one.
const day = (ms: number, hydrated: boolean, locale: string) =>
  hydrated ? new Date(ms).toLocaleDateString(locale) : new Date(ms).toISOString().slice(0, 10);

// A step line: a total holds its value until the next transaction changes it.
const stepPath = (points: ReadonlyArray<{ x: number; y: number }>) =>
  points
    .map(({ x, y }, index) => (index === 0 ? `M0 ${HEIGHT} H${x} V${y}` : `H${x} V${y}`))
    .join(' ') + ` H${WIDTH}`;

const areaPath = (points: ReadonlyArray<{ x: number; y: number }>) =>
  `${stepPath(points)} V${HEIGHT} Z`;

// One equal step per transaction: donations often arrive in bursts, and a time axis would squash them together.
const scale = (
  history: ReadonlyArray<HistoryPoint>,
  max: bigint,
  pick: (point: HistoryPoint) => bigint,
) =>
  history.map((point, index) => ({
    x: (index / history.length) * WIDTH,
    y: TOP + (HEIGHT - TOP) * (1 - Number((pick(point) * 1000n) / max) / 1000),
  }));

export default function FlowChart({ flows }: { flows: ReadonlyArray<Flow> }) {
  const history = balanceHistory(flows);
  const hydrated = useHydrated();
  const { locale } = useLocaleContext();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const [first] = history;
  const last = history.at(-1);

  if (!first || !last) {
    return null;
  }

  // Running totals, so the last point holds both maxima. A box funded before it opened can pay out more than it
  // received; both lines share one scale so neither runs off the chart.
  const top = last.paidOut > last.received ? last.paidOut : last.received;
  const max = top > 0n ? top : 1n;
  const receivedPts = scale(history, max, (point) => point.received);
  const paidOutPts = scale(history, max, (point) => point.paidOut);
  const active = activeIndex !== null ? history[activeIndex] : null;
  const activeRec = activeIndex !== null ? receivedPts[activeIndex] : null;
  const activeOut = activeIndex !== null ? paidOutPts[activeIndex] : null;
  const bandWidth = WIDTH / history.length;

  return (
    // daisyUI centers a `figure` inside a card; the chart needs its caption and axis full width.
    <figure className="flex flex-col items-stretch gap-2">
      <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-base-content/75">
        <span className="flex items-center gap-1.5">
          <svg aria-hidden className="h-2 w-5" viewBox="0 0 20 2">
            <line className="stroke-primary" strokeWidth="2" x2="20" y1="1" y2="1" />
          </svg>
          <fbt desc="Chart legend: total received">Received in total</fbt>
        </span>
        <span className="flex items-center gap-1.5">
          <svg aria-hidden className="h-2 w-5" viewBox="0 0 20 2">
            <line
              className="stroke-secondary"
              strokeDasharray="4 3"
              strokeWidth="2"
              x2="20"
              y1="1"
              y2="1"
            />
          </svg>
          <fbt desc="Chart legend: total paid out">Paid out in total</fbt>
        </span>
        <span aria-live="polite" className="ml-auto tabular-nums">
          {active ? (
            <span>
              {day(active.date, hydrated, locale)} · +{formatXrp(active.received)} / −
              {formatXrp(active.paidOut)} XRP
            </span>
          ) : (
            <fbt desc="Chart: top of the scale">
              Max: <fbt:param name="xrp">{formatXrp(top)}</fbt:param> XRP
            </fbt>
          )}
        </span>
      </figcaption>
      <svg
        className="h-44 w-full overflow-visible rounded-field outline-none focus-visible:ring-2 focus-visible:ring-primary"
        onBlur={() => setActiveIndex(null)}
        onKeyDown={(event) => {
          const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;

          if (step === 0) {
            return;
          }

          event.preventDefault();
          setActiveIndex((index) =>
            Math.min(history.length - 1, Math.max(0, (index ?? history.length) + step)),
          );
        }}
        onPointerLeave={(event) => {
          // A finger "leaves" as it lifts; clearing then would undo the tap that selected the point.
          if (event.pointerType === 'mouse') {
            setActiveIndex(null);
          }
        }}
        preserveAspectRatio="none"
        role="img"
        tabIndex={0}
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
      >
        <title>
          <fbt desc="Chart: accessible summary">
            From <fbt:param name="from">{day(first.date, hydrated, locale)}</fbt:param> to{' '}
            <fbt:param name="to">{day(last.date, hydrated, locale)}</fbt:param>,{' '}
            <fbt:param name="received">{formatXrp(last.received)}</fbt:param> XRP received and{' '}
            <fbt:param name="paidOut">{formatXrp(last.paidOut)}</fbt:param> XRP paid out.
          </fbt>
        </title>
        <line
          className="stroke-base-300/60"
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
          x2={WIDTH}
          y1={TOP}
          y2={TOP}
        />
        <line
          className="stroke-base-300/60"
          strokeDasharray="3 3"
          vectorEffect="non-scaling-stroke"
          x2={WIDTH}
          y1={TOP + (HEIGHT - TOP) / 2}
          y2={TOP + (HEIGHT - TOP) / 2}
        />
        <line className="stroke-base-300" x2={WIDTH} y1={HEIGHT} y2={HEIGHT} />
        <path className="fill-primary/10" d={areaPath(receivedPts)} />
        <path
          className="fill-none stroke-primary"
          d={stepPath(receivedPts)}
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
        <path
          className="fill-none stroke-secondary"
          d={stepPath(paidOutPts)}
          strokeDasharray="6 4"
          strokeWidth="2"
          vectorEffect="non-scaling-stroke"
        />
        {activeRec && activeOut ? (
          <>
            <rect
              className="pointer-events-none fill-primary/10"
              height={HEIGHT - TOP}
              width={bandWidth}
              x={activeRec.x}
              y={TOP}
            />
            <line
              className="pointer-events-none stroke-base-content/40"
              strokeDasharray="2 2"
              vectorEffect="non-scaling-stroke"
              x1={activeRec.x}
              x2={activeRec.x}
              y1={TOP}
              y2={HEIGHT}
            />
          </>
        ) : null}
        {receivedPts.map((pt, index) => (
          <rect
            className="cursor-crosshair fill-transparent"
            height={HEIGHT}
            key={history[index]?.date ?? index}
            onPointerDown={() => setActiveIndex(index)}
            onPointerEnter={() => setActiveIndex(index)}
            width={bandWidth}
            x={pt.x}
            y={0}
          />
        ))}
      </svg>
      <div className="flex justify-between gap-4 text-xs text-base-content/75 tabular-nums">
        <span>{day(first.date, hydrated, locale)}</span>
        <span>{day(last.date, hydrated, locale)}</span>
      </div>
    </figure>
  );
}
