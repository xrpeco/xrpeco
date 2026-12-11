import { fbs } from 'fbtee';
import cx from '../../lib/cx.tsx';
import { Button } from '../../ui/Button.tsx';
import XrpInput from '../../ui/XrpInput.tsx';
import { OWNER_RESERVE_DROPS } from '../../xrpl/account.ts';
import { formatXrp } from '../../xrpl/network.ts';
import type { EscrowBlocker } from '../../xrpl/rlusd.ts';

// What the donor can still fix, one line each. The two issuer reasons are not theirs to fix, so they only say why.
const blockerText = (blocker: EscrowBlocker) =>
  blocker === 'no-issuer'
    ? fbs('This network has no RLUSD.', 'Disaster fund: RLUSD off, no issuer on this network')
    : blocker === 'locking-off'
      ? fbs(
          'RLUSD’s issuer does not allow deposits into escrow on this network yet.',
          'Disaster fund: RLUSD off, the issuer has not enabled escrow',
        )
      : blocker === 'box-line'
        ? fbs(
            'This fund cannot take RLUSD: the issuer has deep-frozen its RLUSD trust line.',
            'Disaster fund: RLUSD off, the fund’s RLUSD trust line is deep-frozen',
          )
        : fbs(
            'You do not hold that much RLUSD.',
            'Disaster fund: RLUSD off, the donor balance is too low',
          );

export default function SonaeDepositForm({
  amount,
  blocker,
  currency,
  onAmount,
  onCurrency,
  onSubmit,
  rlusdDisabled,
  showCurrency,
  submitDisabled,
}: {
  amount: string;
  blocker: EscrowBlocker | null;
  currency: 'RLUSD' | 'XRP';
  onAmount: (value: string) => void;
  onCurrency: (currency: 'RLUSD' | 'XRP') => void;
  onSubmit: () => void;
  rlusdDisabled: boolean;
  showCurrency: boolean;
  submitDisabled: boolean;
}) {
  const rlusd = currency === 'RLUSD';

  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      {showCurrency ? (
        <fieldset className="join">
          {(['XRP', 'RLUSD'] as const).map((code) => (
            <button
              aria-pressed={currency === code}
              className={cx(
                'btn join-item btn-sm',
                currency === code ? 'btn-primary' : 'btn-outline',
              )}
              disabled={code === 'RLUSD' && rlusdDisabled}
              key={code}
              onClick={() => onCurrency(code)}
              type="button"
            >
              {code}
            </button>
          ))}
        </fieldset>
      ) : null}
      <XrpInput
        className="w-40"
        label={
          rlusd
            ? fbs('Amount in RLUSD', 'Disaster fund: amount label, RLUSD')
            : fbs('Amount in XRP', 'Disaster fund: amount label')
        }
        onChange={onAmount}
        placeholder="3"
        unit={currency}
        value={amount}
      />
      <Button disabled={submitDisabled} type="submit">
        <fbt desc="Disaster fund: deposit button">Deposit in escrow</fbt>
      </Button>
      <p className="w-full text-xs text-base-content/70">
        <fbt desc="Disaster fund: XRP reserve each deposit escrow holds back in the donor's wallet">
          Each deposit is an escrow your wallet owns: the ledger keeps{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP of your balance
          aside until it is released to the fund or returned to you.
        </fbt>
      </p>
      {blocker !== null ? (
        <p className="w-full text-sm text-base-content/70">{blockerText(blocker)}</p>
      ) : null}
    </form>
  );
}
