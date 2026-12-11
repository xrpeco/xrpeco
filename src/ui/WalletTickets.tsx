import { useLocaleContext } from 'fbtee';
import { OWNER_RESERVE_DROPS } from '../xrpl/account.ts';
import { formatXrp, useClient } from '../xrpl/network.ts';
import { readTickets } from '../xrpl/offline.ts';
import useLedger from '../xrpl/useLedger.ts';
import { LedgerError, LedgerLoading } from './LedgerState.tsx';
import { OfflineLink } from './nav.tsx';

/** The Tickets on the ledger that can still sign an offline payment. Each is a ledger object that holds reserve. */
export default function WalletTickets({ address }: { address: string }) {
  const client = useClient();
  const { locale } = useLocaleContext();
  const tickets = useLedger(() => readTickets(client, address), address);

  if (tickets.status === 'loading') {
    return <LedgerLoading rows={1} />;
  }

  if (tickets.status === 'error') {
    return <LedgerError error={tickets.error} onRetry={tickets.reload} />;
  }

  const count = tickets.data.length;

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">
        <fbt desc="Wallet: heading for the number of payments possible without signal">
          Payments you can make without signal
        </fbt>
      </h2>
      <p className="font-display text-4xl font-semibold tabular-nums">
        {count.toLocaleString(locale)}
      </p>
      {count === 0 ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <span>
            <fbt desc="Wallet: none ready for offline payments">
              None left. Get ready on the{' '}
              <fbt:param name="link">
                <OfflineLink className="link" href="/pay">
                  <fbt desc="Wallet: link to the pay page">Pay page</fbt>
                </OfflineLink>
              </fbt:param>{' '}
              while you have signal.
            </fbt>
          </span>
        </div>
      ) : (
        <p className="text-sm text-base-content/80">
          <fbt desc="Wallet: deposit held by the payments ready offline">
            They hold{' '}
            <fbt:param name="xrp">{formatXrp(OWNER_RESERVE_DROPS * BigInt(count))}</fbt:param> XRP
            of your balance as a deposit. It comes back as you use them.
          </fbt>
        </p>
      )}
    </div>
  );
}
