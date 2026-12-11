import { Link } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { Download } from 'lucide-react';
import { useState } from 'react';
import { fetchJpyRates, freeeCsv, jpyRows } from '../campaign/jpyCsv.ts';
import { flowsCsv } from '../campaign/stats.ts';
import useHydrated from '../lib/useHydrated.ts';
import type { Flow } from '../xrpl/ledger.ts';
import {
  explorerAccount,
  explorerTx,
  formatXrp,
  isMainnet,
  shortAddress,
  useNetwork,
} from '../xrpl/network.ts';
import { formatMicro, type RlusdFlow } from '../xrpl/rlusd.ts';

const NO_LABELS: ReadonlyMap<string, string> = new Map();
const NO_RLUSD: ReadonlyArray<RlusdFlow> = [];

// One row per transaction, newest first: each amount carries its own currency and is never converted.
const tableRows = (flows: ReadonlyArray<Flow>, rlusd: ReadonlyArray<RlusdFlow>) =>
  [
    ...flows.map((flow) => ({ amount: `${formatXrp(flow.drops)} XRP`, flow })),
    ...rlusd.map((flow) => ({ amount: `${formatMicro(flow.micro)} RLUSD`, flow })),
  ].sort((a, b) => (b.flow.closedAt ?? 0) - (a.flow.closedAt ?? 0));

// Indexed boxes render their rows on the server, which knows neither the reader's time zone nor locale: the server
// and hydration print UTC so both agree, then the local time replaces it.
export const LedgerTime = ({ ms }: { ms: number | null }) => {
  const hydrated = useHydrated();
  const { locale } = useLocaleContext();

  if (ms === null) {
    return null;
  }

  const date = new Date(ms);

  return (
    <time dateTime={date.toISOString()}>
      {hydrated
        ? date.toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' })
        : `${date.toISOString().slice(0, 16).replace('T', ' ')} UTC`}
    </time>
  );
};

const saveCsv = (csv: string, name: string) => {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  // Revoking in the same task can cancel the download before it starts (older Safari).
  setTimeout(() => URL.revokeObjectURL(url), 0);
};

// Yen values need one rate per currency and day; a file with a day missing would book that row at 0 yen, so none is
// saved until every rate is in.
const YenCsvButton = ({
  flows,
  labels,
  rlusd,
  testnet,
}: {
  flows: ReadonlyArray<Flow>;
  labels: ReadonlyMap<string, string>;
  rlusd: ReadonlyArray<RlusdFlow>;
  /** Testnet XRP has no price: the file still uses the mainnet rate, so it is named and labelled as a reference. */
  testnet: boolean;
}) => {
  const [busy, setBusy] = useState(false);
  const [missing, setMissing] = useState(0);

  // A promise chain, not try/finally: the React Compiler skips a component with `try` and no `catch`.
  const download = () => {
    const rows = jpyRows(flows, rlusd);

    setBusy(true);
    setMissing(0);

    return fetchJpyRates(rows)
      .then((rates) => {
        const failed = [...rates.values()].filter((rate) => rate === null).length;

        if (failed > 0) {
          setMissing(failed);
          return;
        }

        saveCsv(
          freeeCsv(rows, rates, labels, testnet),
          `xrp-eco-freee-jpy${testnet ? '-testnet' : ''}.csv`,
        );
      })
      .finally(() => setBusy(false));
  };

  return (
    <>
      <button
        className="btn w-fit gap-2 btn-outline btn-sm"
        disabled={busy}
        onClick={() => void download()}
        type="button"
      >
        <Download aria-hidden className="size-4" />
        <fbt desc="Ledger table: download button for a yen bank statement CSV that freee and MoneyForward Cloud Accounting can import">
          Bank statement CSV (yen) for freee or MoneyForward Cloud
        </fbt>
      </button>
      <p className="w-full text-xs text-base-content/70">
        <fbt desc="Ledger table: how the yen CSV values XRP and RLUSD, and that it covers only the rows loaded so far">
          Yen values use bitbank&apos;s XRP/JPY closing price of the previous day (Japan time) and,
          for RLUSD, the ECB USD/JPY reference rate of the day. The file holds only the transactions
          loaded above; load older ones first for a whole year.
        </fbt>
        {testnet ? (
          <>
            {' '}
            <fbt desc="Ledger table: yen CSV on testnet, where XRP has no value">
              This is testnet: its XRP has no value, so the yen amounts are for reference only.
            </fbt>
          </>
        ) : null}{' '}
        <fbt desc="Ledger table: which transactions the yen CSV contains and leaves out, and that it is not tax advice">
          The file lists XRP and RLUSD payments and finished XRP escrows. It leaves out network
          fees, the first payment that made this account ready to use, RLUSD escrows, XRP escrows
          not yet finished, reserves, trust lines, other tokens and NFTs, and rows under 1 yen,
          which freee and MoneyForward do not accept. The yen values are for reference and are not
          tax advice: check them with your accountant.
        </fbt>{' '}
        <fbt desc="Ledger table: how the yen CSV imports into freee and MoneyForward, and what is untested">
          In freee and MoneyForward Cloud you pick the date, description and amount columns on
          upload; the MoneyForward import has not been tried with a real account.
        </fbt>
      </p>
      {missing > 0 ? (
        <p className="w-full text-xs text-error" role="alert">
          <fbt desc="Ledger table: yen CSV not saved because some daily rates could not be read">
            No file was saved: the yen rate for <fbt:param name="count">{missing}</fbt:param> day(s)
            could not be read. Try again later.
          </fbt>
        </p>
      ) : null}
    </>
  );
};

// Ledger text is shown as plain text only: anyone can write any memo.
export const Guestbook = ({ donations }: { donations: ReadonlyArray<Flow> }) => {
  const signed = donations.filter((flow) => flow.message);

  return signed.length === 0 ? (
    <p className="text-sm text-base-content/70">
      <fbt desc="Campaign: empty guestbook">
        Messages sent with donations appear here, read straight from the ledger.
      </fbt>
    </p>
  ) : (
    <ol className="flex flex-row-reverse gap-3 overflow-x-auto pb-1 lg:flex-wrap">
      {signed.map((flow) => (
        <li
          className="flex max-h-56 shrink-0 flex-col items-center gap-2 rounded-field border border-base-300 bg-base-100 px-2 py-3 [writing-mode:vertical-rl] sm:max-h-72"
          key={flow.hash}
        >
          <span className="text-lg leading-relaxed">{flow.message}</span>
          <span className="font-mono text-xs text-base-content/70">
            {flow.counterparty.slice(0, 8)}
          </span>
        </li>
      ))}
    </ol>
  );
};

export const FlowTable = ({
  flows,
  labels = NO_LABELS,
  openedAt,
  rlusd = NO_RLUSD,
}: {
  flows: ReadonlyArray<Flow>;
  labels?: ReadonlyMap<string, string>;
  /** Rows closed before this time are marked: they are on the account but not gifts to the box. */
  openedAt?: number;
  /** RLUSD rows, listed among the XRP ones by date. Not added to any total here. */
  rlusd?: ReadonlyArray<RlusdFlow>;
}) => {
  const preset = useNetwork();
  const rows = tableRows(flows, rlusd);

  if (rows.length === 0) {
    return (
      <p className="rounded-box border border-dashed border-base-300 bg-base-200/30 px-4 py-6 text-center text-sm text-base-content/75">
        <fbt desc="Ledger table: empty; escrows and other non-payment transactions are never listed here">
          No payments to list yet.
        </fbt>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <div
        aria-label={fbs('Every transaction, scrollable', 'Ledger table: scroll region label')}
        className="max-h-[28rem] max-w-full overflow-x-auto overflow-y-auto rounded-box border border-base-300 bg-base-100"
        role="region"
        tabIndex={0}
      >
        <table className="table-pin-rows table table-sm">
          <caption className="sr-only">
            <fbt desc="Ledger table: caption">
              Payments into and out of this donation box, newest first, read from the ledger
            </fbt>
          </caption>
          <thead>
            <tr className="bg-base-200">
              <th scope="col">
                <fbt desc="Ledger table: date column">Date</fbt>
              </th>
              <th scope="col">
                <fbt desc="Ledger table: counterparty column">From / to</fbt>
              </th>
              <th className="text-right" scope="col">
                <fbt desc="Ledger table: amount column">Amount</fbt>
              </th>
              <th scope="col">
                <fbt desc="Ledger table: receipt column">Receipt</fbt>
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ amount, flow }) => {
              const label = labels.get(flow.counterparty);
              const early =
                openedAt !== undefined && flow.closedAt !== null && flow.closedAt < openedAt;

              return (
                <tr
                  className={
                    early
                      ? 'bg-base-200/50 transition-colors hover:bg-base-200'
                      : 'transition-colors hover:bg-base-200/70'
                  }
                  key={flow.hash}
                >
                  <td className="whitespace-nowrap">
                    <LedgerTime ms={flow.closedAt} />
                    {early ? (
                      <span className="mt-0.5 badge block w-fit badge-ghost badge-xs whitespace-nowrap">
                        <fbt desc="Ledger table: row that reached the account before the donation box was opened">
                          before this box opened
                        </fbt>
                      </span>
                    ) : null}
                  </td>
                  <td>
                    <a
                      className="link font-mono text-xs link-hover"
                      href={explorerAccount(preset, flow.counterparty)}
                      rel="noreferrer"
                      target="_blank"
                      title={flow.counterparty}
                    >
                      {shortAddress(flow.counterparty)}
                    </a>
                    {label ? <span className="block text-xs">{label}</span> : null}
                  </td>
                  <td
                    className={
                      flow.direction === 'in'
                        ? 'text-right text-success tabular-nums'
                        : 'text-right text-error tabular-nums'
                    }
                  >
                    {flow.direction === 'in' ? '+' : '−'}
                    {amount}
                  </td>
                  <td>
                    {/^DEC0DE0+\d+$/i.test(flow.hash) ? (
                      <span className="font-mono text-xs text-base-content/50">
                        {flow.hash.slice(0, 10)}… (demo)
                      </span>
                    ) : (
                      <Link className="link font-mono text-xs link-hover" href={`/tx/${flow.hash}`}>
                        {flow.hash.slice(0, 10)}…
                      </Link>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          className="btn w-fit gap-2 btn-outline btn-sm"
          onClick={() =>
            // The BOM makes spreadsheet apps read the Japanese in labels and memos as UTF-8.
            saveCsv(
              `\uFEFF${flowsCsv(flows, labels, (hash) => explorerTx(preset, hash), rlusd)}`,
              'xrp-eco-transactions.csv',
            )
          }
          type="button"
        >
          <Download aria-hidden className="size-4" />
          <fbt desc="Ledger table: CSV download button">Download CSV</fbt>
        </button>
        <YenCsvButton flows={flows} labels={labels} rlusd={rlusd} testnet={!isMainnet(preset)} />
      </div>
    </div>
  );
};
