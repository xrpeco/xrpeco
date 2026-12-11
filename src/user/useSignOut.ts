import { useRouter } from '@void/react';
import { fbs } from 'fbtee';
import { useFateClient } from 'react-fate';
import {
  OFFLINE_CACHE,
  OFFLINE_HOME,
  OFFLINE_PATHS,
  STAGED_OFFLINE_CACHE,
} from '../lib/offlinePaths.ts';

// Loaded on sign-out, not at the top: the auth client is large and only this handler needs it. Signing out needs
// the network anyway, so a chunk that cannot load offline costs nothing. Outside the hook: the React Compiler cannot
// compile a hook that holds an `import()`.
const loadAuthClient = () => import('./AuthClient.ts').then(({ default: client }) => client);

// Saved page HTML carries the signed-in header; a shared phone must not show it after sign-out. `reads` holds contact
// addresses in its `/api/posts?author=…` URLs, and a new version waiting to take over saved the tool pages aside.
export const clearSignedInCaches = async () => {
  if (!('caches' in window)) {
    return;
  }

  await Promise.all(['pages', 'reads', STAGED_OFFLINE_CACHE].map((name) => caches.delete(name)));

  // The tool pages are saved again signed out, so they still open offline. `add` replaces a copy only once the fetch
  // succeeded; when it fails (offline, or the server is down) the signed-in copy goes, and that page opens offline
  // again once it was opened online.
  const tools = await caches.open(OFFLINE_CACHE);
  await Promise.all(
    [...OFFLINE_PATHS, OFFLINE_HOME].map((path) => tools.add(path).catch(() => tools.delete(path))),
  );
};

/** Signs the user out and refreshes the current page's data. */
export default function useSignOut() {
  const router = useRouter();
  const fate = useFateClient();

  return async () => {
    // fate's saved read cache (IndexedDB) holds this user's boxes and lists; a shared phone must not keep them.
    // Cleared before the sign-out so the client still has the signed-in user's cache.
    await fate.persistence?.clearCache().catch(() => {});

    const AuthClient = await loadAuthClient();
    const signedOut = await AuthClient.signOut();

    // The session is still open: clearing the signed-in caches and refreshing would only hide that from the person.
    if (signedOut.error) {
      throw new Error(
        fbs(
          'Could not sign out, so you are still signed in. Check your signal and try again.',
          'Sign out: the server did not end the session',
        ),
      );
    }

    await clearSignedInCaches();

    router.flushAll();
    await router.refresh({ preserveState: false });
  };
}
