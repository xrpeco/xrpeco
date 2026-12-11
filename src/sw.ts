import * as v from 'valibot';
import { BackgroundSyncPlugin } from 'workbox-background-sync';
import { clientsClaim } from 'workbox-core';
import { ExpirationPlugin } from 'workbox-expiration';
import { enable as enableNavigationPreload } from 'workbox-navigation-preload';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
  type PrecacheEntry,
} from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst, NetworkFirst, NetworkOnly } from 'workbox-strategies';
import {
  CODE_CACHE,
  OFFLINE_CACHE,
  OFFLINE_HOME,
  OFFLINE_PATHS,
  STAGED_OFFLINE_CACHE,
} from './lib/offlinePaths.ts';
import { SAVED_AT_HEADER } from './lib/savedRead.ts';
import { alertPayload, readAlert } from './news/alertPayload.ts';

// The DOM lib types `self` as Window, so declare only the worker globals this file touches.
type ExtendableEvent = { waitUntil: (p: Promise<unknown>) => void };

declare const self: {
  __WB_MANIFEST: Array<PrecacheEntry>;
  addEventListener: {
    (type: 'install' | 'activate', listener: (event: ExtendableEvent) => void): void;
    (type: 'message', listener: (event: { data: unknown }) => void): void;
    (
      type: 'push',
      listener: (event: ExtendableEvent & { data: { text: () => string } | null }) => void,
    ): void;
    (
      type: 'notificationclick',
      listener: (event: ExtendableEvent & { notification: Notification }) => void,
    ): void;
  };
  clients: {
    matchAll: (options: { includeUncontrolled: boolean; type: 'window' }) => Promise<
      ReadonlyArray<{
        focus: () => Promise<object>;
        navigate: (url: string) => Promise<object | null>;
      }>
    >;
    openWindow: (url: string) => Promise<object | null>;
  };
  registration: {
    showNotification: (title: string, options: NotificationOptions) => Promise<void>;
  };
  skipWaiting: () => Promise<void>;
};

// `registerType: 'prompt'` in `vite.config.ts`: a new worker waits until the update toast (`src/ui/UpdatePrompt.tsx`)
// asks it to take over, so a payment form being filled in is never reloaded under the visitor.
self.addEventListener('message', (event) => {
  if (v.is(v.object({ type: v.literal('SKIP_WAITING') }), event.data)) {
    void self.skipWaiting();
  }
});

clientsClaim();

// Navigations start fetching while the worker boots, instead of after; the strategies below use that response.
enableNavigationPreload();

// Every hashed JS/CSS chunk and `offline.html`, so a tool page's code is here before anyone opens it offline.
// `cleanURLs` would also answer an eventual `/offline` route from the precached file while online.
precacheAndRoute(self.__WB_MANIFEST, { cleanURLs: false });

cleanupOutdatedCaches();

const toolPaths: ReadonlyArray<string> = OFFLINE_PATHS;

// The tool pages and the home are not precached: the precache answers cache-first, which would freeze the header
// (signed-in user, locale) at install time even online. Instead they are fetched at install, and every online visit
// replaces the copy. The home is fetched too because the first page load happens before this worker controls the
// page, so a visitor who opened only `/` would otherwise have no home offline. `addAll` fails the install if one is
// missing, so the previous worker, whose copies still match its chunks, stays in charge.
// The install saves them aside and they go live on activation: a new worker may wait for days, and while it waits the
// active one still serves the `tools` cache offline with its own precached chunks, which the new HTML does not name.
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(STAGED_OFFLINE_CACHE).then((cache) => cache.addAll([...toolPaths, OFFLINE_HOME])),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const [staged, live] = await Promise.all([
        caches.open(STAGED_OFFLINE_CACHE),
        caches.open(OFFLINE_CACHE),
      ]);

      await Promise.all(
        (await staged.keys()).map(async (request) => {
          const response = await staged.match(request);

          if (response) {
            await live.put(request, response);
          }
        }),
      );
      await caches.delete(STAGED_OFFLINE_CACHE);
    })(),
  );
});

// `NetworkFirst` falls back to its saved copy only when the fetch fails, and an origin or edge outage answers with a
// 5xx instead. Throwing here makes such an answer count as a failed fetch, so the saved copy is served.
const savedCopyOnServerError = {
  fetchDidSucceed: async ({ response }: { response: Response }) => {
    if (response.status >= 500) {
      throw new Error(`Server answered ${response.status}`);
    }

    return response;
  },
};

const tools = new NetworkFirst({
  cacheName: OFFLINE_CACHE,
  // A dying signal in a shelter often connects but never answers; paying must not wait on it.
  networkTimeoutSeconds: 4,
  // One copy per page: `/pay?to=…` from the contacts opens the saved `/pay`.
  plugins: [
    savedCopyOnServerError,
    { cacheKeyWillBeUsed: async ({ request }) => new URL(request.url).pathname },
  ],
});

const pages = new NetworkFirst({
  cacheName: 'pages',
  // The installed app opens `/` and `/give`: on a link that never answers it must not hang until the TCP timeout. The
  // timeout only falls back when a saved copy exists, so a slow live page without one still loads.
  networkTimeoutSeconds: 10,
  // A full disk drops these copies and the map tiles first, so the precache and the tool pages stay.
  plugins: [
    new ExpirationPlugin({ maxAgeSeconds: 24 * 60 * 60, maxEntries: 100, purgeOnQuotaError: true }),
  ],
});

// Precached URLs carry a `__WB_REVISION__` query, so the entry has to be resolved through workbox
// instead of `caches.match('/offline.html')`.
const offlineFallback = createHandlerBoundToURL('/offline.html');

registerRoute(
  ({ request }) => request.mode === 'navigate',
  async (options) => {
    try {
      const { pathname } = options.url;

      return await (
        toolPaths.includes(pathname) || pathname === OFFLINE_HOME ? tools : pages
      ).handle(options);
    } catch {
      // Every other page is server-rendered, so without a saved copy it has nothing of its own to show.
      return offlineFallback(options);
    }
  },
);

// The app's own code, fonts and styles that are not precached (a box page, another language, the chat): cached the
// first time a page asks, so a page saved while online also opens offline. Same origin only: a third-party script
// such as Cloudflare's analytics beacon would be fetched by this worker under its own CSP's connect-src, fail, and
// must not be pinned for 30 days anyway. Apart from images, so a browsed map's tiles never push the code out.
registerRoute(
  ({ url }) => url.origin === location.origin && url.pathname.startsWith('/assets/'),
  new CacheFirst({
    cacheName: CODE_CACHE,
    plugins: [
      new ExpirationPlugin({ maxAgeSeconds: 30 * 24 * 60 * 60, maxEntries: 200 }),
      // While a new version waits, a tool page opened online is saved as the new build, whose chunks only the
      // waiting worker's precache holds (hashed files are stored under their plain URL). Without this, its on-demand
      // code (the QR scanner, the outbox senders) would fail offline until that worker takes over.
      {
        cachedResponseWillBeUsed: async ({ cachedResponse, request }) =>
          cachedResponse ?? (await caches.match(request)) ?? null,
      },
    ],
  }),
);

// Images, ours and other sites' (GSI map tiles).
registerRoute(
  ({ request }) => request.destination === 'image',
  new CacheFirst({
    cacheName: 'images',
    plugins: [
      new ExpirationPlugin({
        maxAgeSeconds: 30 * 24 * 60 * 60,
        maxEntries: 200,
        purgeOnQuotaError: true,
      }),
    ],
  }),
);

// A signed report whose POST fails is kept here too and replayed when signal returns, even with every tab closed
// (Chromium; elsewhere on the next worker start). The page keeps its own copy and sends it again; every one of these
// endpoints is idempotent, so the second arrival is a no-op.
// `?photo=1` marks a photo post (pages/board.tsx): too big to keep, so it fails now instead of being queued.
registerRoute(
  ({ url }) =>
    ['/api/anpi', '/api/posts', '/api/proxy-anpi'].includes(url.pathname) &&
    !url.searchParams.has('photo'),
  new NetworkOnly({
    plugins: [new BackgroundSyncPlugin('eco-reports', { maxRetentionTime: 7 * 24 * 60 })],
  }),
  'POST',
);

// The public feeds a shelter reads (alerts, the board, family posts). The last answer is kept for a week and served
// when the network does not answer, stamped with when it was fetched so the page says it is a saved copy
// (src/ui/SavedCopyNote.tsx). Both are public and the same for everyone, so nothing here depends on who is signed in.
const SAVED_READS = new Set(['/api/news', '/api/posts']);

registerRoute(
  ({ url }) => url.origin === location.origin && SAVED_READS.has(url.pathname),
  new NetworkFirst({
    cacheName: 'reads',
    // Same reason as the tool pages: a dying signal connects but never answers.
    networkTimeoutSeconds: 6,
    plugins: [
      savedCopyOnServerError,
      new ExpirationPlugin({ maxAgeSeconds: 7 * 24 * 60 * 60, maxEntries: 60 }),
      {
        cachedResponseWillBeUsed: async ({ cachedResponse }) => {
          if (!cachedResponse) {
            return null;
          }

          const headers = new Headers(cachedResponse.headers);
          headers.set(SAVED_AT_HEADER, cachedResponse.headers.get('date') ?? '');

          return new Response(cachedResponse.body, {
            headers,
            status: cachedResponse.status,
            statusText: cachedResponse.statusText,
          });
        },
        // `/api/news?since=<now - window>` differs on every call: keep one copy per query, not one per second.
        cacheKeyWillBeUsed: async ({ request }) => {
          const url = new URL(request.url);

          if (url.searchParams.has('since')) {
            url.searchParams.set('since', 'window');
          }

          return url.href;
        },
      },
    ],
  }),
);

self.addEventListener('push', (event) => {
  const { body, kind, tag, title, url } = readAlert(event.data?.text() ?? '');

  event.waitUntil(
    self.registration.showNotification(title, {
      // Android draws the badge from the alpha channel alone; the full icon's square would show as a blank tile.
      badge: '/icon-monochrome.svg',
      body,
      data: { url },
      icon: '/icon.svg',
      requireInteraction: kind === 'call',
      tag,
    }),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();

  const parsed = v.safeParse(alertPayload, event.notification.data);
  const target = parsed.success ? parsed.output.url : '/news';

  event.waitUntil(
    self.clients
      .matchAll({ includeUncontrolled: true, type: 'window' })
      .then(([open]) =>
        open ? open.navigate(target).then(() => open.focus()) : self.clients.openWindow(target),
      ),
  );
});
