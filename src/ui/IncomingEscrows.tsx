import { useLocaleContext } from 'fbtee';
import { cancelDate, finishDate, formatEscrowAmount, readEscrows } from '../xrpl/escrow.ts';
import { formatXrp, shortAddress, useClient } from '../xrpl/network.ts';
import useLedger from '../xrpl/useLedger.ts';
import { LedgerError } from './LedgerState.tsx';
import { OfflineLink } from './nav.tsx';

const DAY_MS = 24 * 60 * 60 * 1000;

/** Whole hours left, rounded up, when the deadline is under a day away; null otherwise (far off, or passed). */
export const hoursLeft = (until: Date, now: number) => {
  const left = until.getTime() - now;

  return left > 0 && left < DAY_MS ? Math.ceil(left / (60 * 60 * 1000)) : null;
};

/** Escrows other people locked for this address: when each can be received, and when it returns to its sender. */
export default function IncomingEscrows({ address }: { address: string }) {
  const { locale } = useLocaleContext();
  const client = useClient();

  const escrows = useLedger(async () => {
    const held = await readEscrows(
      client,
      address,
      (escrow) => escrow.Destination === address && escrow.Account !== address,
    );

    return { checkedAt: Date.now(), held };
  }, address);

  if (escrows.status === 'error') {
    return <LedgerError error={escrows.error} onRetry={escrows.reload} />;
  }

  if (escrows.status !== 'ready' || escrows.data.held.length === 0) {
    return null;
  }

  const { checkedAt, held } = escrows.data;

  return (
    <div className="flex flex-col gap-2">
      <h2 className="text-xl font-semibold">
        <fbt desc="Wallet: incoming escrows heading">Deposits waiting for you</fbt>
      </h2>
      <ul className="flex flex-col gap-2 text-sm">
        {held.map((escrow) => {
          const from = finishDate(escrow);
          const until = cancelDate(escrow);
          // After the deadline it can no longer be received, only cancelled back to the sender, so the last day must
          // not read as "today" only.
          const hours = until === null ? null : hoursLeft(until, checkedAt);

          return (
            <li className="flex flex-col gap-0.5" key={`${escrow.Account}:${escrow.sequence}`}>
              <span className="flex flex-wrap items-center gap-3">
                <span className="font-semibold tabular-nums">
                  {formatEscrowAmount(escrow.Amount, formatXrp)}
                </span>
                <span className="font-mono text-xs" title={escrow.Account}>
                  {shortAddress(escrow.Account)}
                </span>
                {hours !== null ? (
                  <span className="badge badge-warning">
                    <fbt desc="Wallet: incoming escrow returns to the sender within a day, hours left">
                      <fbt:param name="hours" number>
                        {hours}
                      </fbt:param>{' '}
                      hours left
                    </fbt>
                  </span>
                ) : null}
              </span>
              <span className="text-base-content/80">
                {escrow.Condition ? (
                  <fbt desc="Wallet: incoming escrow locked by a claim code; where else it can be received">
                    To receive it, you need the claim code the sender gives you. A municipal office
                    or an accredited{' '}
                    <fbt:param name="proxy">
                      <OfflineLink className="link" href="/proxy">
                        <fbt desc="Wallet: link to the proxy page from an incoming escrow">
                          proxy
                        </fbt>
                      </OfflineLink>
                    </fbt:param>{' '}
                    can also receive it with you.
                  </fbt>
                ) : from !== null && from.getTime() > checkedAt ? (
                  <fbt desc="Wallet: incoming escrow can be received from a date and time">
                    You can receive this from{' '}
                    <fbt:param name="date">{from.toLocaleString(locale)}</fbt:param>.
                  </fbt>
                ) : (
                  <fbt desc="Wallet: incoming escrow can be received now, with a link to the relief page where it is received">
                    You can receive this.{' '}
                    <fbt:param name="link">
                      <OfflineLink className="link" href="/relief">
                        <fbt desc="Wallet: link from an incoming escrow to the relief page to receive it">
                          Receive it on the relief page
                        </fbt>
                      </OfflineLink>
                    </fbt:param>
                  </fbt>
                )}
              </span>
              {until !== null ? (
                <span
                  className={hours !== null ? 'font-medium text-warning' : 'text-base-content/70'}
                >
                  <fbt desc="Wallet: incoming escrow can no longer be received after a date and time; then it can be cancelled back to the sender">
                    If you don’t receive it by{' '}
                    <fbt:param name="date">{until.toLocaleString(locale)}</fbt:param>, you can no
                    longer receive it, and a cancel transaction returns it to the sender.
                  </fbt>
                </span>
              ) : null}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
