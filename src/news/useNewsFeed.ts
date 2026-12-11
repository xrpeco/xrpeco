import { useEffect, useState } from 'react';
import * as v from 'valibot';
import { connectLiveStream } from 'void/live/client';
import type { Prefecture } from '../lib/prefectures.ts';
import { savedAt } from '../lib/savedRead.ts';
import useOnline from '../lib/useOnline.ts';
import { type NewsEntry, newsResponseSchema, newsTopic } from './feeds.ts';

type NewsFeed =
  | { status: 'loading' }
  | { status: 'error' }
  // `at`: when this list was fetched. `failed`: a refresh after it failed, so the list may be stale. `saved`: the
  // service worker answered from its saved copy, fetched at that time.
  | { at: number; failed?: true; items: Array<NewsEntry>; saved?: number; status: 'ready' };

/** `/api/news` for a prefecture (items published in the last `windowMs`, when given), refetched on each live nudge. */
export default function useNewsFeed(prefecture: Prefecture | '', windowMs?: number): NewsFeed {
  const online = useOnline();
  const [state, setState] = useState<NewsFeed & { pref: Prefecture | '' }>({
    pref: prefecture,
    status: 'loading',
  });

  // The cleanup closes the stream, which ends the subscription with it (react-doctor matches `.subscribe` only).
  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup
  useEffect(() => {
    let alive = true;
    let controller: AbortController | null = null;

    const load = () => {
      controller?.abort();
      controller = new AbortController();
      const at = Date.now();
      const since = windowMs === undefined ? '' : `&since=${at - windowMs}`;

      return fetch(`/api/news?pref=${encodeURIComponent(prefecture)}${since}`, {
        signal: controller.signal,
      })
        .then(async (response) => {
          if (!response.ok) {
            throw new Error(String(response.status));
          }

          const { items } = v.parse(newsResponseSchema, await response.json());

          if (alive) {
            setState({
              at,
              items,
              pref: prefecture,
              saved: savedAt(response) ?? undefined,
              status: 'ready',
            });
          }
        })
        .catch(() => {
          if (alive) {
            setState((current) =>
              current.pref === prefecture && current.status === 'ready'
                ? { ...current, failed: true }
                : { pref: prefecture, status: 'error' },
            );
          }
        });
    };

    void load();

    // The cron nudges this topic when something changes; the nudge carries no data, the list is refetched.
    // `close()` in the cleanup rejects a subscribe still in flight (a quick prefecture switch, leaving the page),
    // and a stream that fails to open rejects too. Either way the list above is already loaded, so a lost
    // subscription only means no live refresh until the next visit.
    // Offline there is nothing to open: each retry would log a failed request. Coming back online reruns this effect.
    let stream: ReturnType<typeof connectLiveStream> | undefined;

    if (online) {
      stream = connectLiveStream('/api/news-live', { retryDelay: 5000 });
      stream
        .subscribe({
          id: `news-${windowMs ?? 'all'}`,
          onEvent: () => void load(),
          topic: newsTopic(prefecture),
        })
        .catch(() => {});
    }

    return () => {
      alive = false;
      controller?.abort();
      stream?.close();
    };
  }, [prefecture, windowMs, online]);

  return state.pref === prefecture ? state : { status: 'loading' };
}
