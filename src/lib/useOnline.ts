import { useSyncExternalStore } from 'react';

// `navigator.onLine` only knows that a network is attached. On a shelter Wi-Fi with no internet, or a signal that
// connects but never answers, it stays true while every request hangs, so the header said "Online" and links waited
// on a client navigation that never came back. Whenever it says online, one request confirms it: a static file that
// Cloudflare serves without running the Worker and that no Service Worker route answers. A captive portal answers
// with its login page, which is not that file.
const PROBE_URL = '/manifest.webmanifest';
// The Service Worker gives up on the tool pages after 4 s and on the saved feeds after 6 s.
const PROBE_TIMEOUT_MS = 6000;
// The outbox retries on the same beat (src/lib/useOutboxFlush.ts).
const RETRY_MS = 15_000;

const listeners = new Set<() => void>();
let reachable = true;
let retry: ReturnType<typeof setTimeout> | undefined;

const notify = () => {
  for (const listener of listeners) {
    listener();
  }
};

const probe = async () => {
  clearTimeout(retry);

  if (!navigator.onLine) {
    return;
  }

  // react-doctor-disable-next-line react-doctor/async-defer-await -- the `listeners.size` check below must run after the await: it asks whether anyone still listens once the probe is back
  const answered = await fetch(PROBE_URL, {
    cache: 'no-store',
    method: 'HEAD',
    redirect: 'manual',
    signal: AbortSignal.timeout(PROBE_TIMEOUT_MS),
  }).then(
    (response) => response.ok && /json/.test(response.headers.get('content-type') ?? ''),
    () => false,
  );

  if (listeners.size === 0) {
    return;
  }

  // A hidden tab waits: `onVisible` asks again when it comes back to the front.
  if (!answered && document.visibilityState === 'visible') {
    retry = setTimeout(probe, RETRY_MS);
  }

  if (answered !== reachable) {
    reachable = answered;
    notify();
  }
};

const onOnline = () => {
  notify();
  void probe();
};

const onVisible = () => {
  if (document.visibilityState === 'visible') {
    void probe();
  }
};

export const subscribeOnline = (onChange: () => void) => {
  listeners.add(onChange);

  if (listeners.size === 1) {
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', notify);
    document.addEventListener('visibilitychange', onVisible);
    void probe();
  }

  return () => {
    listeners.delete(onChange);

    if (listeners.size === 0) {
      clearTimeout(retry);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', notify);
      document.removeEventListener('visibilitychange', onVisible);
    }
  };
};

export const isOnline = () => navigator.onLine && reachable;

export default function useOnline() {
  return useSyncExternalStore(subscribeOnline, isOnline, () => true);
}
