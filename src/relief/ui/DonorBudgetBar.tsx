import { fbs } from 'fbtee';
import cx from '../../lib/cx.tsx';
import { donorBarSegments, type DonorBarKey } from '../donorBar.ts';
import type { summarizeDonorFlows } from '../engine.ts';
import { statusLabel } from './reliefView.ts';

// The colors are the ones /relief already uses for these states: the stats on top and the Layer 3 flow diagram.
const BAR_COLOR: Record<DonorBarKey, string> = {
  held: 'bg-primary',
  paid: 'bg-success',
  returned: 'bg-warning',
  unused: 'bg-base-content/20',
};

export const barLabel = (key: DonorBarKey) =>
  key === 'paid'
    ? statusLabel('claimed')
    : key === 'held'
      ? statusLabel('escrowed')
      : key === 'returned'
        ? statusLabel('reclaimed')
        : fbs(
            'Not yet used',
            'Relief donor budget bar: budget neither held, paid out nor returned',
          );

const percentText = (percent: number) => `${percent.toLocaleString()}%`;

const BAR_KEYS: ReadonlyArray<DonorBarKey> = ['paid', 'held', 'returned', 'unused'];

/** Legend swatch: the color, hidden from assistive tech because the text beside it names the state. */
export const BarSwatch = ({ barKey }: { barKey: DonorBarKey }) => (
  <span
    aria-hidden
    className={cx('inline-block size-2.5 shrink-0 rounded-full', BAR_COLOR[barKey])}
  />
);

/**
 * One donor's budget as a stacked bar. Each segment names its state and exact value on hover and keyboard focus
 * (daisyUI tooltip) and in its label; the values also sit as text below the bar for touch screens.
 */
export default function DonorBudgetBar({
  flow,
}: {
  flow: ReturnType<typeof summarizeDonorFlows>[number];
}) {
  const segments = donorBarSegments(flow);

  // The table scrolls sideways and clips what sticks out of it, so a tooltip may not hang over the bar's left end:
  // segments in the first 40 % open it rightwards from their own edge, the others centered on themselves.
  const drawn = segments.flatMap((segment) =>
    segment.percent > 0 ? [{ ...segment, nearStart: segment.from + segment.percent / 2 < 40 }] : [],
  );

  return (
    <div className="mt-1.5 flex w-44 max-w-full flex-col gap-1">
      <ul
        aria-label={fbs(
          ['Budget split: ', fbs.param('donor', flow.donorTitle)],
          'Relief donor budget bar: group label; the param is the donor name',
        )}
        className="flex h-2.5 w-full rounded-full bg-base-200 ring-1 ring-base-content/15"
      >
        {drawn.map(({ key, nearStart, percent, value }) => {
          const label = barLabel(key);
          const amount = `${value.toLocaleString()} RLUSD (${percentText(percent)})`;

          return (
            <li
              className="tooltip h-full min-w-px first:rounded-s-full last:rounded-e-full data-near:tooltip-start"
              data-near={nearStart ? '' : undefined}
              key={key}
              style={{ width: `${percent}%` }}
            >
              <div className="tooltip-content max-w-44 text-xs">
                <div className="font-semibold">{label}</div>
                <div className="tabular-nums">{amount}</div>
              </div>
              <span
                aria-label={`${label}: ${amount}`}
                className={cx(
                  'block h-full w-full rounded-[inherit] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-base-content',
                  BAR_COLOR[key],
                )}
                role="img"
                tabIndex={0}
              />
            </li>
          );
        })}
      </ul>
      <ul aria-hidden className="flex flex-wrap gap-x-2 gap-y-0.5 text-[11px] tabular-nums">
        {BAR_KEYS.map((key, index) => (
          <li className="flex items-center gap-1" key={key}>
            <BarSwatch barKey={key} />
            {segments[index]!.value.toLocaleString()}
          </li>
        ))}
      </ul>
    </div>
  );
}
