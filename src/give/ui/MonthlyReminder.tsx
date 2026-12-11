import { BellRing } from 'lucide-react';
import { useState } from 'react';
import cx from '../../lib/cx.tsx';
import usePush from '../../lib/usePush.ts';
import { REMIND_BOXES_MAX, REMIND_DAYS } from '../../news/reminder.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import { NO_ZOOM } from '../../ui/Input.tsx';
import { formatXrp, parseXrp } from '../../xrpl/network.ts';

/**
 * "Remind me monthly to give": the day, plus the boxes and amount the page is showing. The reminder only opens
 * the basket with those filled in; the person signs the gift with their passkey, nothing is sent automatically.
 */
export default function MonthlyReminder({
  amount,
  boxes,
  vapidPublicKey,
}: {
  amount: string;
  boxes: ReadonlyArray<string>;
  vapidPublicKey: string | null;
}) {
  const { choice, error, pending, ready, save, stop } = usePush(vapidPublicKey);
  const [day, setDay] = useState(1);
  const reminder = choice?.reminder ?? null;
  const drops = parseXrp(amount);

  if (!vapidPublicKey) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2 border-t border-base-300 pt-4 text-sm">
      <span className="inline-flex items-center gap-1.5 font-medium">
        <BellRing aria-hidden className="size-4 text-primary" />
        <fbt desc="Monthly reminder: heading">Monthly give reminder</fbt>
      </span>
      {reminder ? (
        <>
          <p className="text-xs text-base-content/70">
            <fbt desc="Monthly reminder: status when on; the param is the day of the month">
              A notification arrives on day <fbt:param name="day">{reminder.day}</fbt:param> of
              every month. It opens these boxes; you sign the gift yourself.
            </fbt>{' '}
            {choice?.alerts ? (
              <fbt desc="Monthly reminder: emergency alerts are also on for this device">
                Emergency alerts are on for this device too.
              </fbt>
            ) : (
              <fbt desc="Monthly reminder: emergency alerts are off; only the reminder arrives">
                Emergency alerts are off; only this reminder arrives.
              </fbt>
            )}
          </p>
          <Button
            disabled={pending}
            // A device without alerts has nothing left to get, so it unsubscribes instead of keeping an idle row.
            onClick={() => void (choice?.alerts ? save({ reminder: null }) : stop())}
            className="sm:btn-sm"
            variant="outline"
          >
            <fbt desc="Monthly reminder: turn off">Stop the reminder</fbt>
          </Button>
        </>
      ) : (
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-xs">
            <fbt desc="Monthly reminder: day of the month select label">Day of the month</fbt>
            <select
              className={cx('select sm:select-sm', NO_ZOOM)}
              onChange={(event) => setDay(Number(event.target.value))}
              value={day}
            >
              {REMIND_DAYS.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <Button
            disabled={
              pending ||
              !ready ||
              boxes.length === 0 ||
              boxes.length > REMIND_BOXES_MAX ||
              drops === null
            }
            onClick={() =>
              drops !== null &&
              void save({ reminder: { amount: formatXrp(drops), boxes: [...boxes], day } })
            }
            className="sm:btn-sm"
            variant="outline"
          >
            <fbt desc="Monthly reminder: turn on for the boxes and amount shown">
              Remind me monthly with these boxes
            </fbt>
          </Button>
        </div>
      )}
      <ErrorText error={error} />
    </div>
  );
}
