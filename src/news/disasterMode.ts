import { useQueryState } from 'nuqs';
import type { Prefecture } from '../lib/prefectures.ts';
import usePrefecture from '../lib/usePrefecture.ts';
import { type NewsEntry, SEVERITY } from './feeds.ts';
import useNewsFeed from './useNewsFeed.ts';

// A day covers the first hours that matter after a quake. A JMA warning row carries the time of the office's
// newest report, so a warning that is still being re-issued stays inside the window.
const ACTIVE_MS = 24 * 60 * 60 * 1000;

/**
 * Alerts that switch the app into disaster mode, newest first: critical items (shindo 5- or more, tsunami
 * warning, emergency/danger-level JMA warning) from the last day that name the prefecture. Tsunami items carry
 * no prefecture (their areas are coastlines), so a tsunami warning counts everywhere. Shindo 4 and ordinary
 * warnings stay calm: they happen too often to take over the home screen.
 */
export const activeAlerts = (
  items: ReadonlyArray<NewsEntry>,
  prefecture: Prefecture | '',
  now: number,
): Array<NewsEntry> =>
  items
    .filter(
      (item) =>
        item.severity >= SEVERITY.critical &&
        now - item.publishedAt <= ACTIVE_MS &&
        (item.kind === 'tsunami' || (prefecture !== '' && item.prefectures.includes(prefecture))),
    )
    .toSorted((a, b) => b.publishedAt - a.publishedAt);

/** `?mode=disaster` previews disaster mode without a real alert. */
export default function useDisasterMode() {
  const { prefecture } = usePrefecture();
  const [mode] = useQueryState('mode');
  const feed = useNewsFeed(prefecture, ACTIVE_MS);
  // Offline or failing: a `ready` feed keeps its last list rather than flipping back to calm.
  const alerts = feed.status === 'ready' ? activeAlerts(feed.items, prefecture, feed.at) : [];

  const preview = mode === 'disaster';

  return { active: preview || alerts.length > 0, alerts, prefecture, preview };
}
