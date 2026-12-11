import { useEffect, useEffectEvent } from 'react';
import { readAccount } from './account.ts';
import { useClient } from './network.ts';

const INTERVAL_MS = 10_000;

// An account's PreviousTxnID moves whenever a transaction touches it, so one cheap account_info poll tells us
// when to re-read the history. Polling (instead of a ledger subscription) also works over the JSON-RPC client
// mainnet uses, and pauses in background tabs and offline.
export default function useAccountWatch(account: string, onChange: () => void) {
  const client = useClient();
  const changed = useEffectEvent(onChange);

  useEffect(() => {
    let last: string | null | undefined;
    let stopped = false;

    const check = async () => {
      if (document.hidden || !navigator.onLine) {
        return;
      }

      const state = await readAccount(client, account).catch(() => undefined);

      // A failed read says nothing about the account; remembering it would fire a change on the next success.
      if (state === undefined) {
        return;
      }

      const current = state.status === 'active' ? state.lastTx : null;

      if (!stopped && last !== undefined && current !== last) {
        changed();
      }

      last = current;
    };

    void check();
    const timer = setInterval(() => void check(), INTERVAL_MS);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [account, client]);
}
