import { useCallback, useEffect, useEffectEvent, useState } from 'react';
import useOnline from '../lib/useOnline.ts';

export type LedgerRead<T> =
  | { status: 'loading' }
  | { data: T; status: 'ready' }
  | { error: string; status: 'error' };

// Reads from the ledger after render; `key` changes (or `reload`) start a fresh read, and so does the signal coming
// back. Offline it still reads, because the Service Worker answers some reads from a saved copy; a read that fails
// offline keeps the last result instead of replacing it with an error.
export default function useLedger<T>(read: (() => Promise<T>) | null, key: string) {
  const [state, setState] = useState<LedgerRead<T> & { key: string }>({ key, status: 'loading' });
  const [version, setVersion] = useState(0);
  const online = useOnline();

  const enabled = read !== null;
  const runRead = useEffectEvent(() => (read ? read() : null));

  useEffect(() => {
    if (!enabled) {
      return;
    }

    const promise = runRead();

    if (!promise) {
      return;
    }

    let current = true;
    promise.then(
      (data) => current && setState({ data, key, status: 'ready' }),
      (error: Error) =>
        current &&
        setState((previous) =>
          !online && previous.key === key && previous.status === 'ready'
            ? previous
            : {
                error: error instanceof Error ? error.message : String(error),
                key,
                status: 'error',
              },
        ),
    );

    return () => {
      current = false;
    };
  }, [enabled, key, version, online]);

  const current: LedgerRead<T> = state.key === key ? state : { status: 'loading' };

  return { ...current, reload: useCallback(() => setVersion((value) => value + 1), []) };
}
