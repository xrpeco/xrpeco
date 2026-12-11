import { fbs } from 'fbtee';
import cx from '../lib/cx.tsx';
import { BASE_RESERVE_DROPS } from '../xrpl/account.ts';
import { formatXrp } from '../xrpl/network.ts';
import { OFFLINE_MAX_DROPS, OFFLINE_MAX_MPT, OFFLINE_MAX_RLUSD_MICRO } from '../xrpl/offline.ts';
import { formatMicro } from '../xrpl/rlusd.ts';
import Input, { NO_ZOOM } from './Input.tsx';
import type { PayAsset } from './payAsset.ts';
import XrpInput from './XrpInput.tsx';

// The asset selector (when the wallet holds RLUSD or vouchers) and the amount field for the chosen asset.
const PayAmountFields = ({
  assetChoice,
  setAssetChoice,
  amount,
  setAmount,
  payAssets,
  budget,
  drops,
  assetLeft,
  leftAmount,
}: {
  assetChoice: PayAsset;
  setAssetChoice: (asset: PayAsset) => void;
  amount: string;
  setAmount: (amount: string) => void;
  payAssets: { rlusdMicro: string | null; mpts: Array<{ count: string; id: string }> };
  budget: bigint;
  drops: bigint | null;
  assetLeft: bigint | null;
  leftAmount: bigint;
}) => (
  <>
    {payAssets.rlusdMicro !== null || payAssets.mpts.length > 0 ? (
      <fieldset className="fieldset">
        <legend className="fieldset-legend text-xs">
          <fbt desc="Pay: selector of the kind of money to pay with">Kind of money</fbt>
        </legend>
        <select
          aria-label={fbs('Kind of money', 'Pay: selector of the kind of money to pay with')}
          className={cx('select w-full select-sm', NO_ZOOM)}
          onChange={(event) => {
            const next = event.target.value;

            if (next === 'xrp' || next === 'rlusd') {
              setAssetChoice(next);
              setAmount('');
            } else if (next.startsWith('mpt:')) {
              setAssetChoice(`mpt:${next.slice(4)}`);
              setAmount('');
            }
          }}
          value={assetChoice}
        >
          <option value="xrp">XRP</option>
          {payAssets.rlusdMicro !== null ? (
            <option value="rlusd">RLUSD ({formatMicro(BigInt(payAssets.rlusdMicro))})</option>
          ) : null}
          {payAssets.mpts.map((item) => (
            <option key={item.id} value={`mpt:${item.id}`}>
              {fbs(
                [
                  'Voucher ',
                  fbs.param('id', item.id.slice(0, 8)),
                  '… (',
                  fbs.param('count', item.count),
                  ' held)',
                ],
                'Pay: option for one kind of voucher; params are the start of its number and how many are held',
              )}
            </option>
          ))}
        </select>
      </fieldset>
    ) : null}
    {assetChoice === 'xrp' ? (
      <>
        <XrpInput
          className="w-full"
          label={fbs('Amount in XRP', 'Pay: amount label')}
          onChange={setAmount}
          placeholder="1"
          value={amount}
        />
        <p className="text-sm text-base-content/70">
          <fbt desc="Pay: per-payment limit and XRP left to pay without signal">
            Up to <fbt:param name="max">{formatXrp(OFFLINE_MAX_DROPS)}</fbt:param> XRP per payment.{' '}
            <fbt:param name="budget">{formatXrp(budget > 0n ? budget : 0n)}</fbt:param> XRP left to
            pay without signal.
          </fbt>
        </p>
        {drops !== null && drops > 0n && drops < BASE_RESERVE_DROPS ? (
          <p className="text-sm text-warning">
            <fbt desc="Pay: warning when sending under 1 XRP offline to a wallet that may not be ready to use yet">
              If the receiver’s wallet is not ready to use yet, less than 1 XRP does not arrive and
              still uses up one of your payments without signal.
            </fbt>
          </p>
        ) : null}
      </>
    ) : assetChoice === 'rlusd' ? (
      <>
        <fieldset className="fieldset">
          <legend className="fieldset-legend text-xs">
            <fbt desc="Pay: RLUSD amount label">Amount in RLUSD</fbt>
          </legend>
          <Input
            aria-label={fbs('Amount in RLUSD', 'Pay: RLUSD amount label')}
            className="w-full"
            inputMode="decimal"
            onChange={(event) => setAmount(event.target.value)}
            placeholder="5"
            value={amount}
          />
        </fieldset>
        <p className="text-sm text-base-content/70">
          <fbt desc="Pay: RLUSD offline limit, and the receiver must have turned on receiving RLUSD">
            Up to <fbt:param name="max">{formatMicro(OFFLINE_MAX_RLUSD_MICRO)}</fbt:param> RLUSD per
            payment. The receiver must have already turned on receiving RLUSD.
          </fbt>
        </p>
        {assetLeft !== null ? (
          <p className="text-sm text-base-content/70">
            <fbt desc="Pay: RLUSD left to pay without signal">
              <fbt:param name="left">{formatMicro(leftAmount)}</fbt:param> RLUSD left to pay without
              signal.
            </fbt>
          </p>
        ) : null}
      </>
    ) : (
      <>
        <fieldset className="fieldset">
          <legend className="fieldset-legend text-xs">
            <fbt desc="Pay: amount label, number of vouchers">Number of vouchers</fbt>
          </legend>
          <Input
            aria-label={fbs('Number of vouchers', 'Pay: amount label, number of vouchers')}
            className="w-full"
            inputMode="numeric"
            onChange={(event) => setAmount(event.target.value)}
            placeholder="1"
            value={amount}
          />
        </fieldset>
        <p className="text-sm text-base-content/70">
          <fbt desc="Pay: voucher offline limit, and the receiver must have allowed receiving this voucher">
            Up to <fbt:param name="max">{OFFLINE_MAX_MPT.toLocaleString()}</fbt:param> vouchers per
            payment. The receiver must have already allowed receiving this voucher.
          </fbt>
        </p>
        {assetLeft !== null ? (
          <p className="text-sm text-base-content/70">
            <fbt desc="Pay: number of vouchers left to pay without signal">
              <fbt:param name="left">{leftAmount.toLocaleString()}</fbt:param> vouchers left to pay
              without signal.
            </fbt>
          </p>
        ) : null}
      </>
    )}
  </>
);

export default PayAmountFields;
