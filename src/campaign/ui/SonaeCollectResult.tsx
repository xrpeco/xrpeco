import { Link } from '@void/react';
import { fbs } from 'fbtee';
import { ledgerResultText } from '../../lib/formatError.ts';
import { UNKNOWN_RESULT } from '../../xrpl/batch.ts';
import type { summarizeBatch } from '../../xrpl/batchSummary.ts';
import { formatXrp, shortAddress } from '../../xrpl/network.ts';
import { formatMicro } from '../../xrpl/rlusd.ts';

// Each collected escrow keeps its owner (`Account`) and both amounts; summarizeBatch is generic over the row.
type CollectedRow = { Account: string; drops: bigint; micro: bigint };

export default function SonaeCollectResult({
  summary,
}: {
  summary: NonNullable<ReturnType<typeof summarizeBatch<CollectedRow>>>;
}) {
  return (
    <div aria-live="polite" className="flex flex-col gap-2">
      <h3 className="font-semibold">
        <fbt desc="Disaster fund: collect result totals">
          Collected <fbt:param name="landed">{formatXrp(summary.landedDrops)}</fbt:param> XRP, not
          collected <fbt:param name="missed">{formatXrp(summary.missedDrops)}</fbt:param> XRP
        </fbt>
        {summary.landedMicro > 0n || summary.missedMicro > 0n ? (
          <>
            {' '}
            <fbt desc="Disaster fund: collect result totals in RLUSD, apart from XRP">
              and <fbt:param name="landed">{formatMicro(summary.landedMicro)}</fbt:param> RLUSD
              collected, <fbt:param name="missed">{formatMicro(summary.missedMicro)}</fbt:param>{' '}
              RLUSD not collected
            </fbt>
          </>
        ) : null}
      </h3>
      <ul className="flex flex-col gap-1 text-sm">
        {summary.rows.map((row) => (
          <li className="flex flex-wrap items-center gap-3" key={row.hash}>
            <span className="font-mono text-xs" title={row.Account}>
              {shortAddress(row.Account)}
            </span>
            <span className="tabular-nums">
              {row.micro > 0n ? `${formatMicro(row.micro)} RLUSD` : `${formatXrp(row.drops)} XRP`}
            </span>
            {row.landed ? (
              <>
                <span className="badge badge-soft badge-sm whitespace-nowrap badge-success">
                  <fbt desc="Disaster fund: escrow released">Released</fbt>
                </span>
                <Link className="link" href={`/tx/${row.hash}`}>
                  <fbt desc="Disaster fund: receipt link">Receipt</fbt>
                </Link>
              </>
            ) : row.result === UNKNOWN_RESULT ? (
              <span className="badge h-auto badge-soft py-0.5 text-left badge-sm whitespace-normal badge-warning">
                <fbt desc="Disaster fund: no node answered whether this escrow was released">
                  Result not read yet. Reload the page to check.
                </fbt>
              </span>
            ) : (
              <span className="badge h-auto badge-soft py-0.5 text-left badge-sm whitespace-normal badge-error">
                <fbt desc="Disaster fund: escrow not released">
                  Not released:{' '}
                  <fbt:param name="result">
                    {row.result
                      ? ledgerResultText(row.result, 'inner')
                      : fbs('skipped', 'Disaster fund: inner transaction skipped')}
                  </fbt:param>
                </fbt>
              </span>
            )}
          </li>
        ))}
      </ul>
      {summary.missedDrops > 0n || summary.missedMicro > 0n ? (
        <p className="text-sm text-base-content/70">
          <fbt desc="Disaster fund: retry hint">
            Escrows that were not released stay in the list above; collect again to retry.
          </fbt>
        </p>
      ) : null}
    </div>
  );
}
