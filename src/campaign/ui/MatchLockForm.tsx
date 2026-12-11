import { fbs } from 'fbtee';
import cx from '../../lib/cx.tsx';
import { MAX_UNITS } from '../../match/lockPlan.ts';
import { Button } from '../../ui/Button.tsx';
import { NO_ZOOM } from '../../ui/Input.tsx';
import XrpInput from '../../ui/XrpInput.tsx';

/** The sponsor's form for locking matching units in escrow; the parent owns the values and the submit. */
export default function MatchLockForm({
  days,
  deadlineMs,
  onDaysChange,
  onSubmit,
  onUnitChange,
  onUnitsChange,
  submitDisabled,
  unit,
  units,
}: {
  days: string;
  /** When the box has a deadline, the units run until it; without one, the sponsor picks a day count. */
  deadlineMs: number | null;
  onDaysChange: (value: string) => void;
  onSubmit: () => void;
  onUnitChange: (value: string) => void;
  onUnitsChange: (value: string) => void;
  submitDisabled: boolean;
  unit: string;
  units: string;
}) {
  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <XrpInput
        className="w-36"
        label={fbs('Amount per unit', 'Matching: amount of one sponsor unit')}
        onChange={onUnitChange}
        value={unit}
      />
      <label className={cx('input w-28', NO_ZOOM)}>
        <input
          aria-label={fbs('Number of units', 'Matching: how many units the sponsor locks')}
          className="min-w-0 grow"
          max={MAX_UNITS}
          min={1}
          onChange={(event) => onUnitsChange(event.target.value)}
          required
          type="number"
          value={units}
        />
        <fbt desc="Matching: unit counter suffix">units</fbt>
      </label>
      {deadlineMs === null ? (
        <label className={cx('input w-28', NO_ZOOM)}>
          <input
            aria-label={fbs(
              'Days until unreleased units return',
              'Matching: how long the units stay locked when the box has no deadline',
            )}
            className="min-w-0 grow"
            min={1}
            onChange={(event) => onDaysChange(event.target.value)}
            required
            type="number"
            value={days}
          />
          <fbt desc="Matching: days suffix">days</fbt>
        </label>
      ) : null}
      <Button disabled={submitDisabled} type="submit" variant="outline">
        <fbt desc="Matching: sponsor locks matching units in escrow">Lock matching units</fbt>
      </Button>
      <p className="w-full text-xs text-base-content/70">
        <fbt desc="Matching: sponsor note on confirmations and reserve">
          One passkey confirmation for every 8 units. Each unit holds the ledger&apos;s owner
          reserve until it is released or returned.
        </fbt>
      </p>
    </form>
  );
}
