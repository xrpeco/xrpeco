import type { ReactNode } from 'react';
import { formatXrp } from '../xrpl/network.ts';
import { OFFLINE_MAX_DROPS } from '../xrpl/offline.ts';

/**
 * A scanned code accepted without signal. Only the signature can be checked offline: neither the payer's balance nor
 * whether their Ticket was already spent is known, so the per-payment cap is what bounds the loss.
 */
export default function OfflineAccepted({
  capped,
  children,
}: {
  /** A payment to this wallet; relayed claims move none of the scanner's money and have no cap to show. */
  capped: boolean;
  children: ReactNode;
}) {
  return (
    <div className="alert flex flex-col items-start alert-soft alert-warning" role="status">
      <span className="text-3xl font-bold tabular-nums">{children}</span>
      <span>
        <fbt desc="Receive: accepted offline, only the signature is known">
          The signature is valid. The balance is unknown until the network is back.
        </fbt>
      </span>
      {capped ? (
        <span className="text-sm">
          <fbt desc="Receive: per-payment cap shown next to an accepted offline payment">
            This app caps each payment without signal at{' '}
            <fbt:param name="max">{formatXrp(OFFLINE_MAX_DROPS)}</fbt:param> XRP (or 100 RLUSD /
            100,000 voucher units). Until it shows as Settled, this amount may still not arrive.
          </fbt>
        </span>
      ) : null}
      <span className="text-sm">
        <fbt desc="Receive: accepted offline payment is sent once one of them has signal with the app open, and may bounce">
          It is sent when one of you has signal again with this app open. If the payer has too
          little or this offline payment was already used, it bounces and shows as Bounced.
        </fbt>
      </span>
    </div>
  );
}
