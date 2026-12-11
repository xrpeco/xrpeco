import * as v from 'valibot';
import { env } from 'void/env';
import { historyClient } from '../xrpl/serverClient.ts';
import { verifierAddress } from '../xrpl/verifier.ts';
import { readReleasedBoxes } from './release.ts';

const FRESH_SECONDS = 60;
// A stale list still answers the page at once while the ledger is read again behind it; only a cold cache waits.
const KEEP_SECONDS = 86_400;
const READ_AT = 'x-read-at';

// Refreshes this isolate is running, by cache key: stale hits during a slow read start no second scan. Never awaited by
// another request (a Worker must not wait on a promise from another request's context), only checked.
const refreshing = new Set<string>();

const readAndStore = async (cache: Cache, key: Request, verifier: string) => {
  const released = await readReleasedBoxes(historyClient(env.XRPL_NETWORK), verifier).catch(
    (error: unknown) => {
      // eslint-disable-next-line no-console -- the only trace of why the cards say "Release not confirmed"
      console.error('released boxes: ledger unread', error);

      return null;
    },
  );

  if (released === null) {
    return null;
  }

  const accounts = [...released];

  await cache.put(
    key,
    Response.json(accounts, {
      headers: {
        'cache-control': `public, max-age=${KEEP_SECONDS}`,
        [READ_AT]: String(Date.now()),
      },
    }),
  );

  return accounts;
};

/**
 * The accounts of every box the verifier's ECO_KAIHO credential names, one ledger read shared by all requests for a
 * minute and refreshed behind a stale answer after that; null when a cold read fails (not cached, so the next request
 * tries again).
 */
export const releasedBoxAccounts = async (
  origin: string,
  waitUntil: (task: Promise<unknown>) => void,
): Promise<Array<string> | null> => {
  const verifier = verifierAddress(env);

  if (verifier === null) {
    return [];
  }

  const cache = await caches.open('released-boxes');
  const key = new Request(`${origin}/released-boxes/${verifier}`);
  const cached = await cache.match(key);

  if (!cached) {
    return readAndStore(cache, key, verifier);
  }

  if (
    Date.now() - Number(cached.headers.get(READ_AT) ?? 0) > FRESH_SECONDS * 1000 &&
    !refreshing.has(key.url)
  ) {
    refreshing.add(key.url);
    waitUntil(
      readAndStore(cache, key, verifier).finally(() => {
        refreshing.delete(key.url);
      }),
    );
  }

  return v.parse(v.array(v.string()), await cached.json());
};
