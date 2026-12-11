import { useAtomValue } from 'jotai';
import { atomWithStorage } from 'jotai/utils';
import * as v from 'valibot';
import useHydrated from './useHydrated.ts';

const CHANGE_EVENT = 'eco:storage';

type Area = 'localStorage' | 'sessionStorage';

/**
 * Code that writes storage itself (the outboxes inside their `navigator.locks` sections, wallet setup) calls this so
 * atoms in this tab re-read the key. Other tabs hear the browser's own `storage` event.
 */
export const notifyStored = (key: string) =>
  globalThis.dispatchEvent?.(new CustomEvent(CHANGE_EVENT, { detail: key }));

const read = <T>(area: Area, key: string, schema: v.GenericSchema<unknown, T>, fallback: T): T => {
  // jotai reads once when the atom is created, and `db/schema.ts` imports modules that create atoms. Node 25 has a
  // `localStorage` getter that warns on stderr, which fails the deploy's schema drift check.
  if (typeof window === 'undefined') {
    return fallback;
  }

  try {
    const raw = globalThis[area].getItem(key);

    if (raw === null) {
      return fallback;
    }

    let value: unknown = raw;

    try {
      value = JSON.parse(raw);
    } catch {
      // Older builds stored some plain strings (`eco:prefecture`) without JSON quotes.
    }

    const parsed = v.safeParse(schema, value);

    return parsed.success ? parsed.output : fallback;
  } catch {
    // Without storage every read returns the fallback.
    return fallback;
  }
};

/**
 * A JSON value read straight from Web Storage, validated on every read. For the code that writes a key itself (the
 * offline outboxes inside their `navigator.locks` sections, payment-channel caches) instead of through an atom.
 */
export const readStoredJson = <T>(
  key: string,
  schema: v.GenericSchema<unknown, T>,
  fallback: T,
  area: Area = 'localStorage',
): T => {
  try {
    const raw = globalThis[area]?.getItem(key);

    if (raw === null) {
      return fallback;
    }

    const parsed = v.safeParse(schema, JSON.parse(raw));

    return parsed.success ? parsed.output : fallback;
  } catch {
    return fallback;
  }
};

/**
 * Device state in Web Storage, validated on every read so a corrupt or outdated value falls back instead of throwing.
 * Read it with `useStored`, never `useAtomValue`: see there.
 */
export const storedAtom = <T>(
  key: string,
  schema: v.GenericSchema<unknown, T>,
  fallback: T,
  area: Area = 'localStorage',
) => {
  const stored = atomWithStorage<T>(
    key,
    fallback,
    {
      getItem: () => read(area, key, schema, fallback),
      removeItem: () => {
        try {
          globalThis[area].removeItem(key);
        } catch {
          // Without storage the change lasts only for this page view.
        }
      },
      setItem: (_, value) => {
        try {
          globalThis[area].setItem(key, JSON.stringify(value));
        } catch {
          // Without storage the change lasts only for this page view.
        }
      },
      subscribe: (_, callback) => {
        const reread = () => callback(read(area, key, schema, fallback));

        const onStorage = (event: StorageEvent) => {
          if (event.storageArea === globalThis[area] && (event.key === key || event.key === null)) {
            reread();
          }
        };

        const onChange = (event: Event) => {
          if ('detail' in event && event.detail === key) {
            reread();
          }
        };

        window.addEventListener('storage', onStorage);
        window.addEventListener(CHANGE_EVENT, onChange);

        return () => {
          window.removeEventListener('storage', onStorage);
          window.removeEventListener(CHANGE_EVENT, onChange);
        };
      },
    },
    // The browser reads the key when this module loads, so client navigations render the stored value at once.
    { getOnInit: true },
  );

  return Object.assign(stored, { fallback });
};

/**
 * The server renders every stored atom as its `fallback`. While a part of the page hydrates, this returns the same
 * `fallback` even if the atom already holds the stored value (an earlier hydrated part may have loaded it), then
 * re-renders with the stored value. After hydration it returns the stored value straight away.
 */
export const useStored = <T>(stored: ReturnType<typeof storedAtom<T>>): T => {
  const hydrated = useHydrated();

  const value = useAtomValue(stored);

  return hydrated ? value : stored.fallback;
};

export type BrowserStorageInfo = {
  persisted: boolean | null;
  quotaMb: number | null;
  usageMb: number | null;
};

/** Every field is null where the StorageManager API is missing or throws. */
export const readBrowserStorageInfo = async (): Promise<BrowserStorageInfo> => {
  if (typeof navigator === 'undefined' || !('storage' in navigator)) {
    return { persisted: null, quotaMb: null, usageMb: null };
  }

  const [persisted, estimate] = await Promise.all([
    navigator.storage.persisted?.().catch(() => null) ?? Promise.resolve(null),
    navigator.storage.estimate?.().catch(() => null) ?? Promise.resolve(null),
  ]);

  return {
    persisted,
    quotaMb: estimate?.quota ? Math.round((estimate.quota / (1024 * 1024)) * 10) / 10 : null,
    usageMb: estimate?.usage ? Math.round((estimate.usage / (1024 * 1024)) * 10) / 10 : null,
  };
};

/** Requests persistent device storage so offline wallets, contacts, and outboxes are not silently evicted. */
export const requestPersistentStorage = async (): Promise<boolean> => {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
    return false;
  }

  try {
    return await navigator.storage.persist();
  } catch {
    return false;
  }
};
