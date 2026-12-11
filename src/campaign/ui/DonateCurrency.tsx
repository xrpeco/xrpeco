import { useId } from 'react';
import { type Decimal, formatDecimal } from '../../xrpl/decimal.ts';
import { formatXrp } from '../../xrpl/network.ts';
import { type Asset, assetKey, assetName } from '../../xrpl/tokens.ts';
import type { DonationPlan, Target } from '../donation.ts';

export type PayOption = { asset: Asset; label: string };

// IOU amounts keep their decimals; XRP amounts are whole drops.
const payText = (decimal: Decimal, asset: Asset): string =>
  `${'issuer' in asset ? formatDecimal(decimal) : formatXrp(decimal.digits)} ${assetName(asset)}`;

export default function DonateCurrency({
  amount,
  currency,
  hasRlusd,
  options,
  payWith,
  plan,
  setCurrency,
  setPayWith,
}: {
  amount: string;
  currency: Target;
  // The network has an official RLUSD: only then can the box take RLUSD.
  hasRlusd: boolean;
  options: Array<PayOption>;
  payWith: Asset;
  plan: DonationPlan;
  setCurrency: (currency: Target) => void;
  setPayWith: (asset: Asset) => void;
}) {
  const payWithId = useId();

  return (
    <div className="flex flex-col gap-4">
      {hasRlusd ? (
        <fieldset className="fieldset gap-2 p-0">
          <legend className="fieldset-legend pt-0">
            <fbt desc="Donate: currency legend">Currency</fbt>
          </legend>
          <div className="grid grid-cols-2 gap-2">
            {(['XRP', 'RLUSD'] as const).map((code) => (
              <button
                aria-pressed={currency === code}
                className={currency === code ? 'btn btn-primary' : 'btn btn-outline'}
                disabled={code === 'RLUSD' && !plan.boxTakesAny}
                key={code}
                onClick={() => setCurrency(code)}
                type="button"
              >
                {code}
              </button>
            ))}
          </div>
          {plan.boxNotice !== null ? (
            <p className="label whitespace-normal">
              {plan.boxNotice === 'no-trust-line' ? (
                <fbt desc="Donate: why RLUSD is off, the box has no RLUSD trust line">
                  This box cannot receive RLUSD yet: its organizer has not opened an RLUSD trust
                  line.
                </fbt>
              ) : (
                <fbt desc="Donate: why RLUSD is off, the box's line is frozen or full">
                  This box cannot take RLUSD right now: its trust line is frozen or full.
                </fbt>
              )}
            </p>
          ) : null}
          {plan.rlusd ? (
            <p className="label whitespace-normal">
              <fbt desc="Donate: RLUSD gifts and the sponsor match">
                RLUSD gifts do not release a sponsor&apos;s match.
              </fbt>
            </p>
          ) : null}
        </fieldset>
      ) : null}
      <fieldset className="fieldset gap-2 p-0">
        <legend className="fieldset-legend pt-0" id={payWithId}>
          <fbt desc="Donate: pay-with legend, the kind of money the donor spends">
            Kind of money you pay with
          </fbt>
        </legend>
        <select
          aria-labelledby={payWithId}
          className="select w-full"
          onChange={(event) => {
            const next = options.find(({ asset }) => assetKey(asset) === event.target.value);

            if (next) {
              setPayWith(next.asset);
            }
          }}
          value={assetKey(payWith)}
        >
          {options.map(({ asset, label }) => (
            <option key={assetKey(asset)} value={assetKey(asset)}>
              {label}
            </option>
          ))}
        </select>
        {hasRlusd && plan.conversion === null ? (
          <p className="label whitespace-normal">
            <fbt desc="Donate: hint under the pay-with select, how it differs from the Currency buttons above">
              Currency above is what the box receives; this is what leaves your wallet.
            </fbt>
          </p>
        ) : null}
        {plan.conversion !== null ? (
          <p className="label whitespace-normal">
            <fbt desc="Donate: converted gift, what the box receives and about how much leaves the donor's balance">
              The donation box receives{' '}
              <fbt:param name="received">{`${amount} ${currency}`}</fbt:param>. About{' '}
              <fbt:param name="cost">{payText(plan.conversion.cost, payWith)}</fbt:param> leaves
              your balance (at most{' '}
              <fbt:param name="max">{payText(plan.conversion.max, payWith)}</fbt:param>
              ).
            </fbt>
          </p>
        ) : null}
        {!plan.hasPath ? (
          <p className="label whitespace-normal text-error">
            <fbt desc="Donate: this kind of money cannot be exchanged into this amount right now; what to do">
              Right now this kind of money cannot be exchanged into this amount. Lower the amount,
              or pay with XRP.
            </fbt>
          </p>
        ) : null}
      </fieldset>
    </div>
  );
}
