import { didPage, readDid } from '../../xrpl/did.ts';
import { moneyTrail, type Flow } from '../../xrpl/ledger.ts';
import { explorerAccount, formatXrp, useClient, useNetwork } from '../../xrpl/network.ts';
import useLedger from '../../xrpl/useLedger.ts';

const LOOKUP_LIMIT = 20;

// The organizer's label says who they meant to pay; the page the recipient's own DID names (if set) is the label they chose
// themselves. Showing both lets a reader spot a mismatch.
export default function MoneyTrail({
  flows,
  labels,
}: {
  flows: ReadonlyArray<Flow>;
  labels: ReadonlyMap<string, string>;
}) {
  const client = useClient();
  const preset = useNetwork();
  const trail = moneyTrail(flows);
  const total = trail.reduce((sum, stop) => sum + stop.drops, 0n);
  const key = trail.map((stop) => stop.counterparty).join(',');

  const dids = useLedger(async () => {
    const entries = await Promise.all(
      trail
        .slice(0, LOOKUP_LIMIT)
        .map(
          async (stop) =>
            [
              stop.counterparty,
              didPage(await readDid(client, stop.counterparty).catch(() => null)),
            ] as const,
        ),
    );

    return new Map(entries);
  }, key);

  if (trail.length === 0) {
    return (
      <p className="text-sm text-base-content/70">
        <fbt desc="Money trail: empty">Nothing has been paid out yet.</fbt>
      </p>
    );
  }

  return (
    <ul className="flex flex-col gap-3">
      {trail.map((stop) => {
        const uri = dids.status === 'ready' ? dids.data.get(stop.counterparty) : null;
        const percent = total === 0n ? 0 : Number((stop.drops * 1000n) / total) / 10;

        return (
          <li className="flex flex-col gap-1" key={stop.counterparty}>
            <div className="flex flex-wrap items-baseline justify-between gap-2 text-sm">
              <a
                className="min-w-0 link truncate font-mono"
                href={explorerAccount(preset, stop.counterparty)}
                rel="noreferrer"
                target="_blank"
                title={stop.counterparty}
              >
                {stop.counterparty}
              </a>
              <span className="tabular-nums">
                <fbt desc="Money trail: XRP total and number of payments to one payee">
                  <fbt:param name="xrp">{formatXrp(stop.drops)}</fbt:param> XRP ·{' '}
                  <fbt:plural count={stop.count} many="payments" showCount="yes">
                    payment
                  </fbt:plural>
                </fbt>
              </span>
            </div>
            <span
              className={
                labels.has(stop.counterparty) ? 'text-sm' : 'text-xs text-base-content/70 italic'
              }
            >
              {labels.get(stop.counterparty) ?? (
                <fbt desc="Money trail: payee without an organizer label">unlabelled</fbt>
              )}
            </span>
            {uri ? (
              <span className="text-xs text-base-content/70">
                <fbt desc="Money trail: the page the payee's own DID names; anyone can write any page there">
                  Its own DID says (not checked):
                </fbt>{' '}
                <span className="break-all">{uri}</span>
              </span>
            ) : null}
            <progress
              aria-label={`${stop.counterparty} ${percent}%`}
              className="progress w-full"
              max={100}
              value={percent}
            />
          </li>
        );
      })}
    </ul>
  );
}
