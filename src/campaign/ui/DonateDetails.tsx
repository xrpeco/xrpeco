import { fbs } from 'fbtee';
import cx from '../../lib/cx.tsx';
import Input, { NO_ZOOM } from '../../ui/Input.tsx';
import { MESSAGE_MAX } from '../../xrpl/ledger.ts';
import type { GiftPurpose } from '../../xrpl/meaning.ts';

export default function DonateDetails({
  message,
  purpose,
  setMessage,
  setPurpose,
}: {
  message: string;
  purpose: GiftPurpose;
  setMessage: (message: string) => void;
  setPurpose: (purpose: GiftPurpose) => void;
}) {
  return (
    <>
      <fieldset className="fieldset p-0">
        <legend className="fieldset-legend pt-0">
          <fbt desc="Donate: message legend">Message (optional, public)</fbt>
        </legend>
        <Input
          aria-label={fbs('Message for the guestbook', 'Donate: message label')}
          maxLength={MESSAGE_MAX}
          onChange={(e) => setMessage(e.target.value)}
          placeholder={fbs('A word of support', 'Donate: message placeholder')}
          value={message}
        />
        {message ? (
          <p className="label justify-end tabular-nums">
            {message.length} / {MESSAGE_MAX}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="fieldset p-0">
        <legend className="fieldset-legend pt-0">
          <fbt desc="Donate: purpose legend">What is this gift for?</fbt>
        </legend>
        <select
          aria-label={fbs('What this gift is for', 'Donate: purpose label')}
          className={cx('select w-full', NO_ZOOM)}
          onChange={(e) =>
            setPurpose(
              e.target.value === 'gienkin' || e.target.value === 'shienkin'
                ? e.target.value
                : 'general',
            )
          }
          value={purpose}
        >
          <option value="general">
            {fbs('Wherever it is needed', 'Donate: purpose, general')}
          </option>
          <option value="gienkin">
            {fbs(
              'Meant for the people affected (a wish the ledger records, not a lock)',
              'Donate: purpose, relief money for victims; the DestinationTag records the wish but cannot enforce it',
            )}
          </option>
          <option value="shienkin">
            {fbs(
              'Support for the organizations helping',
              'Donate: purpose, support money for groups',
            )}
          </option>
        </select>
      </fieldset>
    </>
  );
}
