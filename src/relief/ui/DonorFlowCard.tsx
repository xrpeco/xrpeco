import { fbs } from 'fbtee';
import { Download, Layers } from 'lucide-react';
import { useState } from 'react';
import { fetch as fetchRoute } from 'void/client';
import { Button, WRAP_LABEL } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import {
  coversZone,
  donorAreaLabel,
  homeDamageLabel,
  type LedgerGrant,
  type summarizeDonorFlows,
} from '../engine.ts';
import { buildReliefTaxCsv, toJstDate, type DailyFxQuote } from '../taxExport.ts';
import type { DisasterZone, DonorLayer } from '../types.ts';
import DonorBudgetBar, { BarSwatch, barLabel } from './DonorBudgetBar.tsx';
import ReliefFlowDiagram from './ReliefFlowDiagram.tsx';
import { STACKED_TABLE, formatTerm } from './reliefView.ts';

// A day with no rate (the request failed) gets the fixed reference rate, marked 参考値(固定) in the CSV
// (buildReliefTaxCsv). No retry.
const readRate = async (date: string): Promise<DailyFxQuote | null> =>
  fetchRoute('/api/fx', { query: { date }, retry: 0 })
    .then(({ date: day, rateJpy, source }) => ({ date: day, rateJpy, source }))
    .catch(() => null);

/** Layer 3 of /relief: each donor's fund flow, with the daily RLUSD/JPY tax CSV of the grants shown. */
export default function DonorFlowCard({
  donors,
  flows,
  grants,
  zones,
}: {
  donors: ReadonlyArray<DonorLayer>;
  flows: ReturnType<typeof summarizeDonorFlows>;
  grants: ReadonlyArray<LedgerGrant>;
  zones: ReadonlyArray<DisasterZone>;
}) {
  const [fxQuote, setFxQuote] = useState<DailyFxQuote | null>(null);
  const [exportingTax, setExportingTax] = useState(false);

  // The days are read at once, not one after another.
  const downloadTaxCsv = () => {
    setExportingTax(true);

    const dates = [...new Set(grants.map((g) => toJstDate(g.createdAtUnix)))];

    return Promise.all(dates.map(readRate))
      .then((quotes) => {
        const rates = new Map<string, DailyFxQuote>();

        for (const [index, quote] of quotes.entries()) {
          const date = dates[index];

          if (quote && date) {
            rates.set(date, quote);
            setFxQuote(quote);
          }
        }

        const csv = buildReliefTaxCsv(grants, rates);
        const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
        const link = document.createElement('a');
        link.href = url;
        link.download = `xrpeco-relief-tax-${dates[0] ?? 'ledger'}-testnet.csv`;
        link.click();
        URL.revokeObjectURL(url);
      })
      .finally(() => setExportingTax(false));
  };
  // Each is the column header on a wide screen and the cell's own label on a phone (STACKED_TABLE).
  const column = {
    budget: fbs('Budget (rule)', 'Relief donor flow table header: donor budget in rule RLUSD'),
    held: fbs('Held (rule)', 'Relief donor flow table header: rule RLUSD held in escrow'),
    paid: fbs('Paid out (rule)', 'Relief donor flow table header: rule RLUSD paid out'),
    remaining: fbs(
      'Remaining (rule)',
      'Relief donor flow table header: balance the donor can reallocate in rule RLUSD',
    ),
    returned: fbs(
      'Returned (rule)',
      'Relief donor flow table header: rule RLUSD returned after expiry',
    ),
  };

  return (
    <Card id="donors">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <Layers aria-hidden className="size-5 text-accent" />
            <fbt desc="Relief card heading: donor fund flow">
              Layer 3 · Layered donor flows: each donor&apos;s fund flow (end to end)
            </fbt>
          </h2>
          <p className="text-xs text-base-content/70">
            <fbt desc="Relief donor flow: what the diagram and table below show, and where expired funds go">
              Donor layers with different rules pay into the same household together, and an
              unclaimed grant can only go back to its own donor’s ledger account after it expires.
            </fbt>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {fxQuote ? (
            <span className="badge badge-outline font-mono badge-sm">
              {fxQuote.date}: 1 RLUSD = ¥{fxQuote.rateJpy.toFixed(2)} ({fxQuote.source})
            </span>
          ) : null}
          <Button
            className={WRAP_LABEL}
            disabled={exportingTax}
            onClick={() => void downloadTaxCsv()}
            size="sm"
            variant="outline"
          >
            <Download aria-hidden className="size-4" />
            <fbt desc="Relief button: download daily RLUSD/JPY tax CSV">
              Export daily RLUSD/JPY tax CSV
            </fbt>
          </Button>
          <p className="w-full text-xs text-base-content/70">
            <fbt desc="Relief tax CSV: testnet amounts are reference values, and the file holds only the grants loaded on this page">
              This is testnet: its RLUSD has no value and the amounts are the rules’ scaled down, so
              the yen amounts are for reference only. The file holds only the grants loaded on this
              page.
            </fbt>
          </p>
        </div>
      </div>
      <ReliefFlowDiagram donors={donors} grants={grants} />
      <div className="flex flex-col gap-1 text-xs text-base-content/70">
        <p>
          <fbt desc="Relief donor budget bar legend: what each bar under a donor name is; returned grants free their budget again">
            The bar under each donor name splits its budget. Returned and not-yet-used amounts
            together are the Remaining column.
          </fbt>
        </p>
        <ul className="flex flex-wrap gap-x-4 gap-y-1 text-base-content">
          {(['paid', 'held', 'returned', 'unused'] as const).map((key) => (
            <li className="flex items-center gap-1.5" key={key}>
              <BarSwatch barKey={key} />
              {barLabel(key)}
            </li>
          ))}
        </ul>
      </div>
      <div
        role="region"
        tabIndex={0}
        aria-label={fbs(
          'Scrollable area',
          'Scroll region label: a wide table or row that scrolls sideways',
        )}
        className="overflow-x-auto rounded-box border border-base-300 bg-base-100"
      >
        <table className={`table table-sm ${STACKED_TABLE}`}>
          <thead>
            <tr className="bg-base-200/70">
              <th className="min-w-44">
                <fbt desc="Relief table header: donor layer">Donor layer</fbt>
              </th>
              <th className="whitespace-nowrap">
                <fbt desc="Relief donor flow table header: kind of donor">Kind</fbt>
              </th>
              <th className="text-right whitespace-nowrap">{column.budget}</th>
              <th className="text-right whitespace-nowrap">{column.held}</th>
              <th className="text-right whitespace-nowrap">{column.paid}</th>
              <th className="text-right whitespace-nowrap">{column.returned}</th>
              <th className="text-right whitespace-nowrap">{column.remaining}</th>
            </tr>
          </thead>
          <tbody>
            {flows.map((flow) => (
              <tr className="transition-colors hover:bg-base-200/50" key={flow.donorId}>
                <td className="min-w-44">
                  <div className="font-medium">{flow.donorTitle}</div>
                  <DonorBudgetBar flow={flow} />
                </td>
                <td className="whitespace-nowrap">
                  <span className="badge badge-outline badge-xs whitespace-nowrap">
                    {flow.roleLabel}
                  </span>
                </td>
                <td
                  className="text-right font-mono whitespace-nowrap tabular-nums"
                  data-label={column.budget}
                >
                  {flow.budgetRlusd.toLocaleString()}
                </td>
                <td
                  className="text-right font-mono whitespace-nowrap text-primary tabular-nums"
                  data-label={column.held}
                >
                  {flow.escrowedRlusd.toLocaleString()}
                </td>
                <td
                  className="text-right font-mono whitespace-nowrap text-success tabular-nums"
                  data-label={column.paid}
                >
                  {flow.claimedRlusd.toLocaleString()}
                </td>
                <td
                  className="text-right font-mono whitespace-nowrap text-warning tabular-nums"
                  data-label={column.returned}
                >
                  {flow.reclaimedRlusd.toLocaleString()}
                </td>
                <td
                  className="text-right font-mono font-semibold whitespace-nowrap tabular-nums"
                  data-label={column.remaining}
                >
                  {flow.remainingRlusd.toLocaleString()} RLUSD
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <DonorConditions donors={donors} zones={zones} />
      <p className="text-xs text-base-content/70">
        <fbt desc="Relief donor flow: says every column is in rule RLUSD while the testnet escrows lock a scaled-down amount">
          All amounts are in rule-scale RLUSD. The Testnet escrows lock a scaled-down share of each
          grant (faucet limits).
        </fbt>
      </p>
    </Card>
  );
}

/**
 * Each donor's published conditions, and who holds each one to it: the ledger (deadline, payee, return), this app (area,
 * classes, household ceiling) or nobody once paid (use, recorded only).
 */
export function DonorConditions({
  donors,
  zones,
}: {
  donors: ReadonlyArray<DonorLayer>;
  zones: ReadonlyArray<DisasterZone>;
}) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-sm font-semibold">
        <fbt desc="Relief Layer 3: heading of each donor's published conditions">
          Each donor’s conditions
        </fbt>
      </h3>
      <ul className="grid gap-2 md:grid-cols-3">
        {donors.map((donor) => (
          <li className="rounded-box border border-base-300 bg-base-100 p-3 text-xs" key={donor.id}>
            <p className="mb-1.5 font-medium">{donor.title}</p>
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-base-content/70">
                <fbt desc="Relief donor condition label: the wards the donor pays in">Area</fbt>
              </dt>
              <dd>
                {donorAreaLabel(donor.conditions.area)}:{' '}
                {zones
                  .filter((zone) => coversZone(donor, zone))
                  .map((zone) => zone.name)
                  .join(', ')}
              </dd>
              <dt className="text-base-content/70">
                <fbt desc="Relief donor condition label: the disaster-certificate classes the donor pays">
                  Who
                </fbt>
              </dt>
              <dd>{donor.conditions.damage.map(homeDamageLabel).join(', ')}</dd>
              <dt className="text-base-content/70">
                <fbt desc="Relief donor condition label: how long the household has to claim before the money returns">
                  Window
                </fbt>
              </dt>
              <dd>
                <fbt desc="Relief donor condition: claim window in the demo and in production; params are durations">
                  <fbt:param name="demo">{formatTerm(donor.demoTermSeconds)}</fbt:param> (demo),{' '}
                  <fbt:param name="production">{formatTerm(donor.defaultTermSeconds)}</fbt:param>{' '}
                  (production)
                </fbt>
              </dd>
              <dt className="text-base-content/70">
                <fbt desc="Relief donor condition label: what the donor says its money is for">
                  Use
                </fbt>
              </dt>
              <dd>{donor.useRestriction}</dd>
            </dl>
          </li>
        ))}
      </ul>
      <p className="text-xs text-base-content/70">
        <fbt desc="Relief Layer 3: which donor conditions the ledger enforces, which this app applies, and which are only recorded">
          The ledger enforces each window (CancelAfter), pays only the household, and returns an
          unclaimed grant only to its own donor. This app applies the area, the classes and the
          household ceiling before any escrow exists, and Verify recomputes them. The use is written
          in the escrow memo; nothing enforces it once the household has the money.
        </fbt>
      </p>
    </div>
  );
}
