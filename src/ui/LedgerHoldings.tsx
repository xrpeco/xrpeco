import { fbs } from 'fbtee';
import { readObjects } from '../xrpl/account.ts';
import { summarizeHoldings } from '../xrpl/holdings.ts';
import { useClient } from '../xrpl/network.ts';
import useLedger from '../xrpl/useLedger.ts';
import { LedgerError, LedgerLoading } from './LedgerState.tsx';

export default function LedgerHoldings({ address }: { address: string }) {
  const client = useClient();
  const read = useLedger(() => readObjects(client, address).then(summarizeHoldings), address);

  if (read.status === 'loading') {
    return <LedgerLoading rows={1} />;
  }

  if (read.status === 'error') {
    return <LedgerError error={read.error} onRetry={read.reload} />;
  }

  const counts = read.data;

  const held = [
    {
      count: counts.escrows,
      label: fbs('Deposits with a deadline', 'Ledger overview: escrow count label, plain words'),
    },
    {
      count: counts.credentials,
      label: fbs(
        'Certificates (such as a disaster certificate)',
        'Ledger overview: credential count label, plain words',
      ),
    },
    {
      count: counts.tickets,
      label: fbs('Payments without signal', 'Ledger overview: ticket count label, plain words'),
    },
    {
      count: counts.tokens,
      label: fbs(
        'Settings to receive (such as RLUSD)',
        'Ledger overview: trust line (token) count label, plain words',
      ),
    },
    { count: counts.vouchers, label: fbs('Vouchers', 'Ledger overview: voucher count label') },
    { count: counts.checks, label: fbs('Checks', 'Ledger overview: check count label') },
    { count: counts.other, label: fbs('Other', 'Ledger overview: other object count label') },
  ].filter(({ count }) => count > 0);

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">
        <fbt desc="Heading for the at-a-glance summary of what the account holds on the ledger">
          On the ledger
        </fbt>
      </h2>
      {held.length === 0 ? (
        <p className="text-sm text-base-content/70">
          <fbt desc="Shown when the account owns no objects on the ledger">
            Nothing is held on the ledger yet.
          </fbt>
        </p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {held.map(({ count, label }) => (
            <li key={label} className="badge gap-2 badge-lg">
              {label}
              <span className="font-semibold">{count}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
