import { fbs } from 'fbtee';

export default function ReliefStats({
  activeCount,
  donorCount,
  eligibleZones,
  expiredReadyCount,
  issuer,
  totalClaimed,
  totalEscrowed,
  totalReclaimed,
}: {
  activeCount: number;
  donorCount: number;
  eligibleZones: number;
  expiredReadyCount: number;
  issuer: string;
  totalClaimed: number;
  totalEscrowed: number;
  totalReclaimed: number;
}) {
  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={fbs(
        'Scrollable area',
        'Scroll region label: a wide table or row that scrolls sideways',
      )}
      className="stats w-full stats-vertical border border-base-300 bg-base-100 shadow-sm lg:stats-horizontal lg:grid-rows-[auto_auto_auto] [&_.stat]:min-w-0 lg:[&_.stat]:row-span-3 lg:[&_.stat]:grid-rows-subgrid [&_.stat-desc]:whitespace-normal [&_.stat-title]:whitespace-normal [&_.stat-value]:whitespace-normal"
    >
      <div className="stat">
        <div className="stat-title">
          <fbt desc="Relief stat: RLUSD held in time-bound escrow">
            Held in escrow (RLUSD Escrow)
          </fbt>
        </div>
        <div className="stat-value text-primary tabular-nums">
          {totalEscrowed.toLocaleString()} <span className="text-base font-normal">RLUSD</span>
        </div>
        <div className="stat-desc">
          <fbt desc="Relief stat: number of escrows still held or awaiting return">
            <fbt:plural count={activeCount} many="active escrows" showCount="yes">
              active escrow
            </fbt:plural>
          </fbt>
        </div>
      </div>
      <div className="stat">
        <div className="stat-title">
          <fbt desc="Relief stat: RLUSD released to households">Claimed (EscrowFinish)</fbt>
        </div>
        <div className="stat-value text-success tabular-nums">
          {totalClaimed.toLocaleString()} <span className="text-base font-normal">RLUSD</span>
        </div>
        <div className="stat-desc">
          <fbt desc="Relief stat: claimed RLUSD lands directly in the household wallet">
            Paid straight into the household’s wallet
          </fbt>
        </div>
      </div>
      <div className="stat">
        <div className="stat-title">
          <fbt desc="Relief stat: expired RLUSD returned to donors">
            Returned after expiry (EscrowCancel)
          </fbt>
        </div>
        <div className="stat-value text-warning tabular-nums">
          {totalReclaimed.toLocaleString()} <span className="text-base font-normal">RLUSD</span>
        </div>
        <div className="stat-desc">
          <fbt desc="Relief stat: expired escrows can only go back to their donor; count of escrows ready to return">
            Expired grants can only go back to their donor, once someone sends the return (ready to
            return: <fbt:param name="count">{expiredReadyCount}</fbt:param>)
          </fbt>
        </div>
      </div>
      <div className="stat">
        <div className="stat-title">
          <fbt desc="Relief stat: donor layers and eligible zones">
            Donor layers / eligible zones
          </fbt>
        </div>
        <div className="stat-value tabular-nums">
          {donorCount} / {eligibleZones}
        </div>
        <div className="stat-desc font-mono text-xs break-all">
          RLUSD Issuer: {issuer.slice(0, 12)}…
        </div>
      </div>
    </div>
  );
}
