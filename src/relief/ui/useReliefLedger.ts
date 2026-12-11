import { useEffect, useMemo, useState } from 'react';
import { fetch as fetchRoute } from 'void/client';
import { LEDGER_POLL_MS, type LedgerView } from './reliefView.ts';

/**
 * The relief ledger as /relief shows it: polled every few seconds while the tab is shown (each read costs the server
 * three donor histories from a ledger node), read once when the tab is shown again, and re-read at once on `refresh`,
 * with the escrows that passed CancelAfter marked as expired. `nowUnix` ticks every second for the countdowns.
 */
export default function useReliefLedger() {
  const [nowUnix, setNowUnix] = useState(() => Math.floor(Date.now() / 1000));
  const [ledger, setLedger] = useState<LedgerView | null>(null);
  const [loadError, setLoadError] = useState(false);
  // Bumped after each action so the monitor re-reads the ledger at once instead of on the next poll.
  const [ledgerReads, setLedgerReads] = useState(0);
  const refresh = () => setLedgerReads((count) => count + 1);

  useEffect(() => {
    let stopped = false;
    let inFlight = false;

    const load = async () => {
      if (inFlight) {
        return;
      }

      inFlight = true;

      try {
        const next = await fetchRoute('/api/relief-ledger', {
          signal: AbortSignal.timeout(15_000),
        });

        if (!stopped) {
          setLedger(next);
          setLoadError(false);
        }
      } catch {
        if (!stopped) {
          setLoadError(true);
        }
      }

      inFlight = false;
    };

    void load();
    const ticker = window.setInterval(() => setNowUnix(Math.floor(Date.now() / 1000)), 1000);
    const loadIfShown = () => {
      if (!document.hidden) {
        void load();
      }
    };
    const poller = window.setInterval(loadIfShown, LEDGER_POLL_MS);

    document.addEventListener('visibilitychange', loadIfShown);

    return () => {
      stopped = true;
      window.clearInterval(ticker);
      window.clearInterval(poller);
      document.removeEventListener('visibilitychange', loadIfShown);
    };
  }, [ledgerReads]);

  // Between CancelAfter and the keeper's EscrowCancel the ledger still holds the escrow but refuses to release it. It
  // accepts EscrowCancel only once its own close time passes CancelAfter, which can trail this browser's clock by
  // seconds, so an escrow counts as returnable by the last validated close time, never by `nowUnix`.
  const liveGrants = useMemo(() => {
    const ledgerNow = ledger?.ledgerCloseUnix ?? null;

    return (ledger?.grants ?? []).map((grant) =>
      grant.status === 'escrowed' && ledgerNow !== null && ledgerNow > grant.cancelAfterUnix
        ? { ...grant, status: 'expired_ready' as const }
        : grant,
    );
  }, [ledger]);

  return { ledger, liveGrants, loadError, nowUnix, refresh };
}
