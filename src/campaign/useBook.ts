import { useCallback, useEffect, useState } from 'react';
import { readAccount } from '../xrpl/account.ts';
import { MAX_PAGES, readAccountTx, toFlows, type Flow } from '../xrpl/ledger.ts';
import { useClient, useNetwork } from '../xrpl/network.ts';
import { rlusdIssuer, toRlusdFlows, type RlusdFlow } from '../xrpl/rlusd.ts';
import type { LedgerRead } from '../xrpl/useLedger.ts';

export type Book = {
  balance: bigint;
  flows: Array<Flow>;
  /**
   * `partial` while older account_tx pages are still being read, `complete` when every page was read, `truncated`
   * when the page cap was hit and the ledger still has older entries.
   */
  read: 'partial' | 'complete' | 'truncated';
  /** RLUSD gifts and payouts from the same pages; empty on a network without RLUSD. */
  rlusd: Array<RlusdFlow>;
};

// Like useLedger, but shows the newest 200 transactions as soon as they arrive and fills in older pages after.
// Off (`enabled` false) once the server index covers the box: then the page reads only the ledger's newest page.
export default function useBook(account: string, enabled = true) {
  const client = useClient();
  const issuer = rlusdIssuer(useNetwork().key);
  const [state, setState] = useState<LedgerRead<Book>>({ status: 'loading' });
  const [version, setVersion] = useState(0);

  useEffect(() => {
    if (!enabled) {
      return;
    }

    let current = true;

    (async (): Promise<Book | null> => {
      const info = await readAccount(client, account);

      if (info.status === 'missing') {
        return { balance: 0n, flows: [], read: 'complete', rlusd: [] };
      }

      const page = (entries: Parameters<typeof toFlows>[1], more: boolean, last: boolean) =>
        current &&
        setState({
          data: {
            balance: info.balance,
            flows: toFlows(account, entries),
            read: more ? (last ? 'truncated' : 'partial') : 'complete',
            rlusd: issuer ? toRlusdFlows(account, entries, issuer) : [],
          },
          status: 'ready',
        });

      let pages = 0;
      await readAccountTx(client, account, MAX_PAGES, (entries, more) =>
        page(entries, more, ++pages === MAX_PAGES),
      );

      return null;
    })().then(
      (empty) => current && empty && setState({ data: empty, status: 'ready' }),
      (error: Error) =>
        current &&
        setState({
          error: error instanceof Error ? error.message : String(error),
          status: 'error',
        }),
    );

    return () => {
      current = false;
    };
  }, [account, client, enabled, issuer, version]);

  return { ...state, reload: useCallback(() => setVersion((value) => value + 1), []) };
}
