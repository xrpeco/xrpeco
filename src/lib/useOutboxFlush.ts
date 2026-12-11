import { useShared } from '@void/react';
import { useEffect } from 'react';
import * as v from 'valibot';
import {
  isWaitingPayment,
  PAYMENT_OUTBOX_KEY,
  paymentList,
  QUEUED_EVENT,
  REPORT_OUTBOX_KEYS,
} from './outboxKeys.ts';
import type { SharedData } from './shared.ts';

// Read straight from storage: asking the outbox modules would load the ledger client, ed25519 and the schemas on
// every page, and nothing waits on most visits. An outbox is written with `JSON.stringify`, so empty is exactly `[]`.
const somethingWaits = () => {
  const reports = REPORT_OUTBOX_KEYS.some((key) => (localStorage.getItem(key) ?? '[]') !== '[]');

  if (reports) {
    return true;
  }

  try {
    const payments = v.safeParse(
      paymentList,
      JSON.parse(localStorage.getItem(PAYMENT_OUTBOX_KEY) ?? '[]'),
    );

    return payments.success && payments.output.some(isWaitingPayment);
  } catch {
    return false;
  }
};

// The flushers and the ledger client are precached with the other chunks, so this import works offline too.
const flushAll = async (network: SharedData['network']) => {
  const [{ flushOutbox }, { flushAnpi }, { flushPosts }, { flushProxyAnpi }, { clientOf }] =
    await Promise.all([
      import('../xrpl/offline.ts'),
      import('../xrpl/anpi.ts'),
      import('../social/post.ts'),
      import('../proxy/anpi.ts'),
      import('../xrpl/network.ts'),
    ]);

  await Promise.allSettled([
    flushOutbox(clientOf(network)),
    flushAnpi(),
    flushPosts(),
    flushProxyAnpi(),
  ]);
};

// Whoever regains signal first, payer or receiver, sends what was signed offline. Each flush holds a cross-tab
// lock and skips what is already settled, so overlapping triggers only cost a re-read.
export default function useOutboxFlush() {
  const { network } = useShared<SharedData>();

  useEffect(() => {
    const flush = () => {
      void flushAll(network).catch(() => {});
    };

    // `online` misses signal that came back while the tab slept or the phone was locked, hence `visibilitychange`.
    const flushIfWaiting = () => {
      if (navigator.onLine && document.visibilityState === 'visible' && somethingWaits()) {
        flush();
      }
    };

    flushIfWaiting();

    // `navigator.onLine` stays true on a Wi-Fi with no internet, so no `online` event comes when the internet returns:
    // anything that waits (a queued or sent payment, a report) is tried again on a timer while the tab is open.
    const timer = setInterval(flushIfWaiting, 15_000);

    // A new item is tried at once even "offline": a report POST that fails is kept by the worker's Background Sync,
    // which sends it with every tab closed (Chromium).
    window.addEventListener(QUEUED_EVENT, flush);
    window.addEventListener('online', flushIfWaiting);
    document.addEventListener('visibilitychange', flushIfWaiting);

    return () => {
      clearInterval(timer);
      window.removeEventListener(QUEUED_EVENT, flush);
      window.removeEventListener('online', flushIfWaiting);
      document.removeEventListener('visibilitychange', flushIfWaiting);
    };
  }, [network]);
}
