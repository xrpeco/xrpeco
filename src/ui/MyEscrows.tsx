import { useLocaleContext } from 'fbtee';
import { cancelDate, formatEscrowAmount, readEscrows } from '../xrpl/escrow.ts';
import { formatXrp, useClient } from '../xrpl/network.ts';
import useLedger from '../xrpl/useLedger.ts';
import { LedgerError } from './LedgerState.tsx';

// The ledger has no automatic refund: after CancelAfter, the donor (or anyone) sends EscrowCancel. Taking a deposit back
// is done in one place, `Receivables`; this list only shows what is held and from when it can be taken back.
export default function MyEscrows({ address }: { address: string }) {
  const { locale } = useLocaleContext();
  const client = useClient();

  const escrows = useLedger(
    () => readEscrows(client, address, (escrow) => escrow.Account === address),
    address,
  );

  // A failed read is not "no deposits": say so, or the donor may think the money is gone.
  if (escrows.status === 'error') {
    return <LedgerError error={escrows.error} onRetry={escrows.reload} />;
  }

  if (escrows.status !== 'ready' || escrows.data.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">
        <fbt desc="Wallet: my escrows heading">Money you deposited for disasters</fbt>
      </h2>
      <ul className="flex flex-col gap-2">
        {escrows.data.map((escrow) => {
          const refundable = cancelDate(escrow);

          return (
            <li className="flex flex-wrap items-center gap-3" key={escrow.sequence}>
              <span className="tabular-nums">{formatEscrowAmount(escrow.Amount, formatXrp)}</span>
              <span className="min-w-0 font-mono text-xs break-all">{escrow.Destination}</span>
              <span className="text-sm text-base-content/70">
                {refundable === null ? (
                  <fbt desc="Wallet: escrow with no CancelAfter date, so the donor can never take it back">
                    No refund date: it can only be released to the recipient
                  </fbt>
                ) : (
                  <fbt desc="Wallet: escrow refundable from">
                    Refundable from{' '}
                    <fbt:param name="date">{refundable.toLocaleDateString(locale)}</fbt:param>
                  </fbt>
                )}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
