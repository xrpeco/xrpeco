import { fbs } from 'fbtee';
import { RefreshCw, TriangleAlert, WifiOff } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatFriendlyError } from '../lib/formatError.ts';
import useOnline from '../lib/useOnline.ts';
import type { LedgerRead } from '../xrpl/useLedger.ts';

export const LedgerLoading = ({ rows = 3 }: { rows?: number }) => (
  <div aria-busy className="flex flex-col gap-2" role="status">
    <span className="sr-only">{fbs('Reading the ledger', 'Ledger: loading label')}</span>
    {Array.from({ length: rows }, (_, index) => (
      <div aria-hidden className="h-6 w-full skeleton" key={index} />
    ))}
  </div>
);

// Offline every card on a page would fail the same way, so each says it calmly in one line instead of an error.
export const LedgerError = ({ error, onRetry }: { error: string; onRetry: () => void }) =>
  useOnline() ? (
    <div className="alert alert-soft alert-error" role="alert">
      <TriangleAlert aria-hidden className="size-5 shrink-0" />
      <div className="flex min-w-0 flex-col">
        <span className="font-medium">
          <fbt desc="Ledger: read failed">The ledger could not be read.</fbt>
        </span>
        <span className="text-xs break-all">{formatFriendlyError(error)}</span>
      </div>
      <button className="btn shrink-0 btn-outline btn-sm" onClick={onRetry} type="button">
        <RefreshCw aria-hidden className="size-4" />
        <fbt desc="Ledger: retry button">Try again</fbt>
      </button>
    </div>
  ) : (
    <p className="flex items-center gap-2 text-sm text-base-content/70" role="status">
      <WifiOff aria-hidden className="size-4 shrink-0" />
      <fbt desc="Ledger: shown instead of a read error while the device is offline; the read runs again by itself">
        No signal, so the ledger cannot be read. It will be read again when the signal returns.
      </fbt>
    </p>
  );

// Loading and failure look different from "empty": an empty donation box must never be shown while reading.
export default function LedgerState<T>({
  children,
  read,
  rows,
}: {
  children: (data: T) => ReactNode;
  read: LedgerRead<T> & { reload: () => void };
  rows?: number;
}) {
  return read.status === 'loading' ? (
    <LedgerLoading rows={rows} />
  ) : read.status === 'error' ? (
    <LedgerError error={read.error} onRetry={read.reload} />
  ) : (
    children(read.data)
  );
}
