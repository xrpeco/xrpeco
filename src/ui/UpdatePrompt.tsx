import { fbs } from 'fbtee';
import { RefreshCw, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { followUpdates } from '../lib/swUpdate.ts';

const UPDATE_INTERVAL_MS = 60 * 60 * 1000;

// Only the offline tool pages' code is precached (vite.config.ts). The first visit loads its code before the worker
// controls the page, so none of it reached the worker's cache: a language picked then, or this page saved for later,
// would miss a chunk offline. Asked again once the worker is in charge, each lands in its cache with an expiry.
const warmCodeCache = async () => {
  if (!navigator.serviceWorker.controller) {
    await new Promise((resolve) =>
      navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true }),
    );
  }

  const loaded = performance
    .getEntriesByType('resource')
    .map(({ name }) => new URL(name))
    .filter((url) => url.origin === location.origin && url.pathname.startsWith('/assets/'));

  // A precached chunk or one already cached answers `match`; the rest go through the worker's code cache (src/sw.ts).
  await Promise.all(
    loaded.map(async (url) => {
      if (!(await caches.match(url.href))) {
        await fetch(url.href).catch(() => {});
      }
    }),
  );
};

// Void renders the HTML on the server, so VitePWA cannot inject its registration script: this registers the worker
// on hydration. A new version waits (`registerType: 'prompt'`) until the visitor reloads from here, instead of
// reloading a half-filled payment form; closing the toast hides it until the app is next brought to the front.
export default function UpdatePrompt() {
  const [updates, setUpdates] = useState<ReturnType<typeof followUpdates> | null>(null);
  const [offered, setOffered] = useState(false);

  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup, react-doctor/no-fetch-in-effect -- `stop()`, built once the worker registers, clears the interval and listeners and the cleanup calls it; the fetch only warms the worker's code cache, no data is read
  useEffect(() => {
    // The worker exists only in a build (`vp dev` serves no /sw.js, and its 404 would log on every page).
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) {
      return;
    }

    let stop = () => {};
    let live = true;

    navigator.serviceWorker.register('/sw.js', { scope: '/' }).then(
      (registration) => {
        if (!live) {
          return;
        }

        const follow = followUpdates({
          container: navigator.serviceWorker,
          offer: () => setOffered(true),
          registration,
          reload: () => location.reload(),
        });

        // Checks for a new version every hour, when the app comes back to the front or to the network, and when a
        // chunk fails to load: after a deploy the old build's files are gone from the server, and the new worker
        // brings them. Closing the toast must not leave an installed app on the old version for good.
        const onVisible = () => {
          if (document.visibilityState === 'visible') {
            follow.check();
          }
        };
        const timer = setInterval(follow.check, UPDATE_INTERVAL_MS);

        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('online', follow.check);
        window.addEventListener('vite:preloadError', follow.check);
        stop = () => {
          follow.stop();
          clearInterval(timer);
          document.removeEventListener('visibilitychange', onVisible);
          window.removeEventListener('online', follow.check);
          window.removeEventListener('vite:preloadError', follow.check);
        };
        setUpdates(follow);
        void warmCodeCache();
      },
      // No worker (a private window that refuses one): the app works online as before.
      () => {},
    );

    return () => {
      live = false;
      stop();
    };
  }, []);

  return (
    // Under the header, not at the bottom: the dock and the agent button own the bottom corners and would cover it.
    // Always mounted and empty until an update waits: a live region added with its text is often not read out.
    <div className="toast toast-center toast-top z-40 mt-16" role="status">
      {offered && updates ? (
        <div className="alert max-w-[calc(100vw-2rem)] alert-info shadow-lg">
          <RefreshCw aria-hidden className="size-5 shrink-0" />
          <span className="whitespace-normal">
            <fbt desc="Update prompt: a new version of the app is installed and waits for a reload">
              A new version is ready.
            </fbt>
          </span>
          <button className="btn btn-sm" onClick={updates.apply} type="button">
            <fbt desc="Update prompt: button that reloads the page into the new version">
              Reload
            </fbt>
          </button>
          <button
            aria-label={fbs('Close', 'Toast: close button')}
            className="btn btn-circle btn-ghost btn-xs"
            onClick={() => setOffered(false)}
            type="button"
          >
            <X aria-hidden className="size-4" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
