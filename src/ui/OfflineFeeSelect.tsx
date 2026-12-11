import { fbs } from 'fbtee';
import { useState } from 'react';
import cx from '../lib/cx.tsx';
import { useStored } from '../lib/storage.ts';
import { offlineFeeNear } from '../xrpl/ledgerRules.ts';
import { formatXrp } from '../xrpl/network.ts';
import { baseFeeAtom, OFFLINE_FEE, OFFLINE_FEE_CONGESTED } from '../xrpl/offline.ts';
import { NO_ZOOM } from './Input.tsx';

const useFeeNear = () => {
  const baseFee = useStored(baseFeeAtom);

  return baseFee !== null && offlineFeeNear(BigInt(baseFee));
};

/** The Fee to sign an offline transaction with: the congestion preset by default once the network fee nears OFFLINE_FEE. */
export const useOfflineFee = () => {
  const near = useFeeNear();
  const [picked, setPicked] = useState<string | null>(null);

  return [picked ?? (near ? OFFLINE_FEE_CONGESTED : OFFLINE_FEE), setPicked] as const;
};

export default function OfflineFeeSelect({
  fee,
  setFee,
}: {
  fee: string;
  setFee: (fee: string) => void;
}) {
  const near = useFeeNear();

  return (
    <fieldset className="fieldset">
      <legend className="fieldset-legend text-xs">
        <fbt desc="Offline fee: selector label">Network fee</fbt>
      </legend>
      <select
        aria-label={fbs('Network fee', 'Offline fee: selector label')}
        className={cx('select w-full select-sm', NO_ZOOM)}
        onChange={(event) => setFee(event.target.value)}
        value={fee}
      >
        <option value={OFFLINE_FEE}>
          {fbs(
            ['Normal (', fbs.param('xrp', formatXrp(BigInt(OFFLINE_FEE))), ' XRP)'],
            'Offline fee: normal fee option with its XRP amount',
          )}
        </option>
        <option value={OFFLINE_FEE_CONGESTED}>
          {fbs(
            [
              'Congested network (',
              fbs.param('xrp', formatXrp(BigInt(OFFLINE_FEE_CONGESTED))),
              ' XRP)',
            ],
            'Offline fee: higher fee option for a congested network with its XRP amount',
          )}
        </option>
      </select>
      {near ? (
        <p className="text-xs text-warning" role="status">
          <fbt desc="Offline fee: the ledger's base fee is close to the normal offline fee">
            The network fee has risen close to the normal offline fee. A code signed with it may
            never go through; the congested fee is safer. The fee cannot change after signing.
          </fbt>
        </p>
      ) : null}
    </fieldset>
  );
}
