import { createIndexedDBStorage } from '@nkzw/fate-indexeddb';
import { createPersistence } from '@nkzw/fate/persistence';
import { type ReactNode, useEffect, useLayoutEffect, useMemo } from 'react';
import { FateClient } from 'react-fate';
import { createFateClient } from 'react-fate/client';

// A week: a box or the home list seen once opens offline for as long as a shelter stay can take.
const SAVED_FOR_MS = 7 * 24 * 60 * 60 * 1000;

// The user whose cache this device last opened. A different user now (another sign-in, or none after the session
// ended without a sign-out) means the previous cache must go, so it never outlives its owner on a shared phone.
const LAST_KEY = 'eco:fate-user';

const cacheKey = (userId: string | undefined) => `eco:${userId ?? 'anonymous'}`;

const forgetPreviousUser = async (key: string) => {
  const previous = localStorage.getItem(LAST_KEY);
  localStorage.setItem(LAST_KEY, key);

  if (previous && previous !== key) {
    // The saved cache is only reachable through a client's session, so open one for the previous key.
    const old = createFateClient({
      persistence: createPersistence({ key: previous, storage: createIndexedDBStorage() }),
    }).persistence;

    await old?.ready;
    await old?.clearCache();
    old?.dispose();
  }
};

/**
 * A mutation that is never saved offline. A saved mutation is replayed, and the server refuses a replay without
 * idempotency receipts ("Configure createFateServer({ idempotency })"). Every mutation call goes through this by
 * convention: nothing stops a direct `fate.mutations.x(...)`, so a review keeps calls on this path.
 */
export const unsaved =
  <Options extends { persist?: boolean }, Result>(mutation: (options: Options) => Result) =>
  (options: Omit<Options, 'persist'>) =>
    // SAFETY: `persist` is the only key added, and Options declares it as an optional boolean.
    mutation({ ...options, persist: false } as Options);

/**
 * Same client as `VoidFateClient` (void-fate/react), plus a read cache in IndexedDB so a screen seen online still has
 * its data offline: `VoidFateClient` has no `persistence` option. The cache is kept per signed-in user. Server
 * rendering has no IndexedDB and starts empty, as before.
 */
export default function EcoFateClient({
  children,
  origin,
  userId,
}: {
  children: ReactNode;
  origin: string;
  userId: string | undefined;
}) {
  const fate = useMemo(
    () =>
      createFateClient({
        origin,
        persistence:
          typeof indexedDB === 'undefined' || !navigator.locks
            ? undefined
            : createPersistence({
                key: cacheKey(userId),
                maxAge: SAVED_FOR_MS,
                storage: createIndexedDBStorage(),
              }),
        userId,
      }),
    [origin, userId],
  );

  useLayoutEffect(() => () => fate.closeLiveSubscriptions(), [fate]);

  useEffect(() => {
    if (typeof indexedDB !== 'undefined' && navigator.locks) {
      void forgetPreviousUser(cacheKey(userId)).catch(() => {});
    }
  }, [userId]);

  return (
    <FateClient client={fate} key={userId ?? undefined}>
      {children}
    </FateClient>
  );
}
