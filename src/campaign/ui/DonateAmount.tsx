import { Link, useRouter } from '@void/react';
import { fbs } from 'fbtee';
import XrpInput from '../../ui/XrpInput.tsx';
import { OWNER_RESERVE_DROPS } from '../../xrpl/account.ts';
import { formatDecimal } from '../../xrpl/decimal.ts';
import { formatXrp } from '../../xrpl/network.ts';
import { type Asset, assetName } from '../../xrpl/tokens.ts';
import type { DonationPlan } from '../donation.ts';

const QUICK_AMOUNTS = ['1', '5', '10'];

export default function DonateAmount({
  amount,
  currency,
  payWith,
  plan,
  setAmount,
}: {
  amount: string;
  currency: 'RLUSD' | 'XRP';
  payWith: Asset;
  plan: DonationPlan;
  setAmount: (amount: string) => void;
}) {
  const { path, url } = useRouter();

  return (
    <fieldset className="fieldset gap-2 p-0">
      <legend className="fieldset-legend pt-0">
        <fbt desc="Donate: amount legend">Amount</fbt>
      </legend>
      <div className="grid grid-cols-3 gap-2">
        {QUICK_AMOUNTS.map((xrp) => (
          <button
            aria-pressed={amount === xrp}
            className={amount === xrp ? 'btn btn-primary' : 'btn btn-outline'}
            key={xrp}
            onClick={() => setAmount(xrp)}
            type="button"
          >
            {xrp} {currency}
          </button>
        ))}
      </div>
      <XrpInput
        className="w-full"
        label={
          plan.rlusd
            ? fbs('Other amount in RLUSD', 'Donate: custom amount label, RLUSD')
            : fbs('Other amount in XRP', 'Donate: custom amount label')
        }
        onChange={setAmount}
        placeholder={fbs('Other amount', 'Donate: custom amount placeholder')}
        unit={currency}
        value={amount}
      />
      <p
        aria-live="polite"
        className={plan.tooMuch ? 'label whitespace-normal text-error' : 'label whitespace-normal'}
        role={plan.tooMuch ? 'alert' : undefined}
      >
        {!('issuer' in payWith) ? (
          plan.maxSendable === null ? (
            <span aria-hidden className="inline-block h-4 w-32 skeleton" />
          ) : (
            <fbt desc="Donate: spendable balance, with a link to what the reserve is">
              You can send up to <fbt:param name="xrp">{formatXrp(plan.maxSendable)}</fbt:param> XRP
              (the rest is the{' '}
              <fbt:param name="reserve">
                <Link className="link" href="/wallet#reserve">
                  <fbt desc="Link to the explanation of the reserve on the Wallet page">
                    reserve
                  </fbt>
                </Link>
              </fbt:param>
              ).
            </fbt>
          )
        ) : !plan.hasOwnLine ? (
          // /wallet shows a way back to this box while `next` is set (pages/wallet.tsx).
          <fbt desc="Donate: the donor must first turn on receiving RLUSD on the Wallet page, then come back">
            To give RLUSD, first press “Turn on receiving RLUSD” on the{' '}
            <fbt:param name="wallet">
              <Link
                className="link"
                href={`/wallet?next=${encodeURIComponent(`${path}${url.search}`)}`}
              >
                <fbt desc="Donate: link text to the wallet page">wallet</fbt>
              </Link>
            </fbt:param>{' '}
            page (it sets aside{' '}
            <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP). Then come
            back to this page.
          </fbt>
        ) : plan.capacity === null ? (
          <span aria-hidden className="inline-block h-4 w-32 skeleton" />
        ) : (
          <fbt desc="Donate: balance of the asset the donor pays with">
            You hold <fbt:param name="amount">{formatDecimal(plan.capacity)}</fbt:param>{' '}
            <fbt:param name="asset">{assetName(payWith)}</fbt:param>.
          </fbt>
        )}
      </p>
    </fieldset>
  );
}
