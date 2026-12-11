import { Link } from '@void/react';
import { cancelDate, type Escrow, formatEscrowAmount } from '../../xrpl/escrow.ts';
import { formatXrp, shortAddress } from '../../xrpl/network.ts';

export default function SonaeEscrowList({
  held,
  locale,
  walletAddress,
}: {
  held: Array<Escrow>;
  locale: string;
  walletAddress: string | undefined;
}) {
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {held.map((escrow) => {
        const refundable = cancelDate(escrow);

        return (
          <li className="flex flex-wrap gap-3" key={`${escrow.Account}:${escrow.sequence}`}>
            <span className="font-mono text-xs" title={escrow.Account}>
              {shortAddress(escrow.Account)}
            </span>
            {walletAddress === escrow.Account ? (
              <span className="badge badge-soft badge-sm whitespace-nowrap badge-primary">
                <fbt desc="Disaster fund: this deposit is yours">You</fbt>
              </span>
            ) : null}
            <span className="tabular-nums">{formatEscrowAmount(escrow.Amount, formatXrp)}</span>
            <Link className="link text-xs link-hover" href={`/tx/${escrow.PreviousTxnID}`}>
              <fbt desc="Disaster fund: link to the receipt of this deposit">Receipt</fbt>
            </Link>
            <span className="text-base-content/70">
              {refundable === null ? (
                <fbt desc="Disaster fund: escrow with no CancelAfter date, so the donor can never take it back">
                  No refund date: it can only be released to the recipient
                </fbt>
              ) : (
                <fbt desc="Disaster fund: refundable from">
                  Refundable from{' '}
                  <fbt:param name="date">{refundable.toLocaleDateString(locale)}</fbt:param>
                </fbt>
              )}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
