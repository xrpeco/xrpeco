import { formatXrp } from '../../xrpl/network.ts';
import { formatMicro } from '../../xrpl/rlusd.ts';

export default function SonaeHeldHeading({
  count,
  totalMicro,
  totalXrp,
}: {
  count: number;
  totalMicro: bigint;
  totalXrp: bigint;
}) {
  return (
    <h3 className="font-semibold">
      <fbt desc="Disaster fund: held heading">
        Held in escrow:{' '}
        <fbt:plural count={count} many="deposits" showCount="yes">
          deposit
        </fbt:plural>
        {', '}
        <fbt:param name="xrp">{formatXrp(totalXrp)}</fbt:param> XRP
      </fbt>
      {totalMicro > 0n ? (
        <>
          {' '}
          <fbt desc="Disaster fund: RLUSD held in escrow, on its own, never added to XRP">
            and <fbt:param name="rlusd">{formatMicro(totalMicro)}</fbt:param> RLUSD
          </fbt>
        </>
      ) : null}
    </h3>
  );
}
