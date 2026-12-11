import { fbs } from 'fbtee';
import { useFateClient } from 'react-fate';

// Same lazy load as useSignOut: the auth client is large and only this handler needs it.
const loadAuthClient = () => import('./AuthClient.ts').then(({ default: client }) => client);

/**
 * Signs out, then removes everything this site keeps in this browser: the wallet record, outboxes, saved pages and
 * reads, fate's IndexedDB cache, the service worker and its push subscription. Passkeys live in the OS or password
 * manager, where a website cannot delete them. The caller then loads a fresh page.
 */
export default function useClearDevice() {
  const fate = useFateClient();

  return async () => {
    // Before the sign-out, while the client still holds the signed-in user's cache.
    await fate.persistence?.clearCache().catch(() => {});
    // The session is the one thing that ends on the server, so a failed sign-out stops here: on a shared device the
    // next person must not find this account still signed in after "Clear everything".
    const signedOut = await (await loadAuthClient()).signOut();

    if (signedOut.error) {
      throw new Error(
        fbs(
          'Could not sign out, so nothing was cleared. Try again.',
          'Clear device: sign-out failed',
        ),
      );
    }

    localStorage.clear();
    sessionStorage.clear();
    if ('caches' in window) {
      await Promise.all((await caches.keys()).map((name) => caches.delete(name)));
    }
    if ('serviceWorker' in navigator) {
      // Unregistering also ends the push subscription.
      const registrations = await navigator.serviceWorker.getRegistrations();
      await Promise.all(registrations.map((registration) => registration.unregister()));
    }
    if ('databases' in indexedDB) {
      const databases = await indexedDB.databases();
      // Waited for, so the page load below does not cut a deletion short. A database still open elsewhere is
      // deleted once that tab closes ("blocked" is not a failure).
      await Promise.all(
        databases.flatMap(({ name }) =>
          name
            ? [
                new Promise<void>((done) => {
                  const request = indexedDB.deleteDatabase(name);
                  request.onsuccess = request.onerror = request.onblocked = () => done();
                }),
              ]
            : [],
        ),
      );
    }
  };
}
