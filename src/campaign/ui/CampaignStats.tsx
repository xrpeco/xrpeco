import { fbs } from 'fbtee';
import { type ReactNode, useState } from 'react';
import { daysLeft, goalPercent, type GiftStats } from '../../campaign/stats.ts';
import cx from '../../lib/cx.tsx';
import { LedgerTime } from '../../ui/Ledger.tsx';
import { formatXrp } from '../../xrpl/network.ts';
import { formatMicro } from '../../xrpl/rlusd.ts';

const Figure = ({
  desc,
  label,
  value,
}: {
  desc?: ReactNode;
  label: ReactNode;
  value: ReactNode;
}) => (
  <div className="stat content-start px-4 py-3">
    <div className="stat-title text-xs">{label}</div>
    <div className="stat-value text-lg font-medium whitespace-normal tabular-nums">{value}</div>
    {desc ? <div className="stat-desc">{desc}</div> : null}
  </div>
);

// One bordered stat per figure, so a grid of them folds to two columns on a phone instead of one tall list.
const Tile = ({ className, ...figure }: Parameters<typeof Figure>[0] & { className?: string }) => (
  <div className={cx('stats border border-base-300 bg-base-100', className)}>
    <Figure {...figure} />
  </div>
);

export function GoalProgress({
  deadlineMs,
  goalDrops,
  pledged = false,
  received,
}: {
  deadlineMs: number | null;
  goalDrops: number | null;
  /** A pledge box counts what it holds in escrow, not gifts received. */
  pledged?: boolean;
  received: bigint | null;
}) {
  const percent = goalDrops && received !== null ? goalPercent(received, goalDrops) : null;
  // Rendered on the server too: the day count may differ by one across midnight, which is harmless text.
  const [now] = useState(Date.now);
  const days = deadlineMs === null ? null : daysLeft(deadlineMs, now);

  if (goalDrops === null && days === null) {
    return null;
  }

  return (
    <div className="stats w-full border border-base-300 bg-base-100">
      {goalDrops ? (
        <Figure
          desc={
            <progress
              aria-label={fbs('Progress toward the goal', 'Campaign: goal progress bar label')}
              className="progress mt-1 w-full progress-primary"
              max={100}
              value={percent ?? undefined}
            />
          }
          label={
            pledged ? (
              <fbt desc="Campaign: goal label of a pledge box, whose figure is the XRP held in escrow">
                Goal (held in escrow)
              </fbt>
            ) : (
              <fbt desc="Campaign: goal label">Goal</fbt>
            )
          }
          value={`${received === null ? '…' : formatXrp(received)} / ${formatXrp(BigInt(goalDrops))} XRP`}
        />
      ) : null}
      {days !== null ? (
        <Figure
          label={<fbt desc="Campaign: deadline label">Deadline</fbt>}
          value={
            days === 0 ? (
              <fbt desc="Campaign: deadline passed">Ended</fbt>
            ) : (
              <fbt desc="Campaign: days left until the deadline">
                <fbt:param name="days">
                  <span className="countdown">
                    <span aria-label={String(days)} style={{ '--value': Math.min(days, 999) }}>
                      {days}
                    </span>
                  </span>
                </fbt:param>{' '}
                days left
              </fbt>
            )
          }
        />
      ) : null}
    </div>
  );
}

// Gifts start when the box opened; the balance also holds whatever funded the account before. Saying so keeps a
// funded box with no gifts from reading as a contradiction.
export function LedgerFigures({
  balance,
  openedAt,
  paidOut,
  received,
  rlusd = 0n,
}: {
  balance: bigint | null;
  openedAt: number;
  paidOut: bigint;
  received: bigint;
  /** Millionths of RLUSD given since the box opened; its own line, never added to `received`. */
  rlusd?: bigint;
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <Tile
          label={
            <fbt desc="Campaign: total of gifts received since the box opened">Gifts received</fbt>
          }
          value={`${formatXrp(received)} XRP`}
        />
        <Tile
          label={<fbt desc="Campaign: total paid out">Paid out</fbt>}
          value={`${formatXrp(paidOut)} XRP`}
        />
        <Tile
          className="col-span-2 sm:col-span-1"
          label={<fbt desc="Campaign: account balance right now">Balance now</fbt>}
          value={
            balance === null ? (
              <span aria-hidden className="inline-block h-6 w-20 skeleton" />
            ) : (
              `${formatXrp(balance)} XRP`
            )
          }
        />
        {rlusd > 0n ? (
          <Tile
            className="col-span-2 sm:col-span-3"
            label={
              <fbt desc="Campaign: RLUSD gifts received since the box opened">
                RLUSD gifts received
              </fbt>
            }
            value={`${formatMicro(rlusd)} RLUSD`}
          />
        ) : null}
      </div>
      {rlusd > 0n ? (
        <p className="text-xs text-base-content/70">
          <fbt desc="Campaign: RLUSD is shown on its own line">
            RLUSD is not converted to XRP and does not count toward the goal.
          </fbt>
        </p>
      ) : null}
      <p className="text-xs text-base-content/70">
        <fbt desc="Campaign: why gifts received and the balance differ">
          Gifts count donations since the box opened on{' '}
          <fbt:param name="date">
            <LedgerTime ms={openedAt} />
          </fbt:param>. The balance is everything the account holds now, including the
          organizer&apos;s own funding.
        </fbt>
      </p>
    </div>
  );
}

export function GiftFigures({ pending, stats }: { pending: boolean; stats: GiftStats }) {
  // Donors and median are the index's until it reaches the newest gift, while count, total and average already have it.
  const updating = pending ? (
    <fbt desc="Campaign: under the donor count and median gift right after a gift; the server's count catches up within minutes">
      Updates within a few minutes
    </fbt>
  ) : null;

  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <Tile
        desc={updating}
        label={<fbt desc="Campaign: donor count">Donors</fbt>}
        value={stats.donors}
      />
      <Tile
        label={<fbt desc="Campaign: average gift">Average gift</fbt>}
        value={`${formatXrp(stats.average)} XRP`}
      />
      <Tile
        desc={updating}
        label={<fbt desc="Campaign: median gift">Median gift</fbt>}
        value={`${formatXrp(stats.median)} XRP`}
      />
      <Tile
        label={<fbt desc="Campaign: last gift time">Last gift</fbt>}
        value={stats.last === null ? '—' : <LedgerTime ms={stats.last} />}
      />
    </div>
  );
}
