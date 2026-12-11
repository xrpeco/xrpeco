// Shared by the payment outbox (`src/xrpl/offline.ts`) and the signed-report outboxes (`signedOutbox.ts`).
// ponytail: localStorage, not IndexedDB: render paths (budget, pending list) read it synchronously and every entry is
// a few hundred bytes, so the ~5 MB a site gets holds thousands. Photo posts are never queued (`pages/board.tsx`
// sends them now or not at all). The worker never reads it; it keeps its own replay copy of report POSTs (Background
// Sync in `src/sw.ts`).

import { fbs } from 'fbtee';
import * as v from 'valibot';
import './localeSetup.ts';
import { QUEUED_EVENT } from './outboxKeys.ts';
import { notifyStored } from './storage.ts';

const listOf = (raw: string) => {
  try {
    return v.safeParse(v.array(v.unknown()), JSON.parse(raw));
  } catch {
    // Unreadable as a whole: nothing to keep apart from the stash in readEntries.
    return null;
  }
};

/**
 * Reads a list one entry at a time, so an entry the schema rejects (corruption, a schema changed between versions)
 * drops only itself instead of the whole queue. The raw text is stashed under `${key}:bad` before the next write
 * replaces it; the first stash stays, since a later one would only hide what was there before.
 */
export const readEntries = <T>(key: string, schema: v.GenericSchema<unknown, T>): Array<T> => {
  const raw = localStorage.getItem(key);

  if (raw === null) {
    return [];
  }

  const list = listOf(raw);
  const items = list?.success ? list.output : [];

  const kept = items.flatMap((item) => {
    const parsed = v.safeParse(schema, item);

    return parsed.success ? [parsed.output] : [];
  });

  if (!list?.success || kept.length !== items.length) {
    try {
      if (localStorage.getItem(`${key}:bad`) === null) {
        localStorage.setItem(`${key}:bad`, raw);
      }
    } catch {
      // A full disk cannot hold the stash either; the queue still reads.
    }
  }

  return kept;
};

/**
 * Every outbox write goes through here so a full disk surfaces as a readable error instead of a silent loss. Lists
 * are the queues; the one record is the spent Tickets per account.
 */
export const saveOutbox = <T>(
  key: string,
  value: ReadonlyArray<T> | Readonly<Record<string, T>>,
) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    notifyStored(key);
  } catch (error) {
    if (error instanceof DOMException && error.name === 'QuotaExceededError') {
      throw new Error(
        fbs(
          'This device is out of storage, so this was not saved. Send what is waiting, or delete saved data you do not need, then try again.',
          'Outbox: the browser storage is full, so a signed payment or report could not be kept',
        ),
        { cause: error },
      );
    }

    throw error;
  }
};

export const announceQueued = () => {
  globalThis.dispatchEvent?.(new Event(QUEUED_EVENT));
  // Without this, Safari may wipe script-written storage after 7 days without a visit, unsent items included.
  void globalThis.navigator?.storage?.persist?.().catch(() => {});
};

// Web Locks covers tabs; this covers contexts that lack it (Bun, older engines), so overlapping calls in one context
// still run one at a time instead of sending the same payment twice. Each tail swallows its result, so one failed run
// does not skip the next.
const lockTails = new Map<string, Promise<void>>();

/** One flush per outbox across every tab, so two tabs never send the same item at the same moment. */
export const exclusive = <T>(name: string, run: () => Promise<T>): Promise<T> => {
  if (globalThis.navigator?.locks) {
    return navigator.locks.request(name, run);
  }

  const result = (lockTails.get(name) ?? Promise.resolve()).then(run);
  const tail = result.then(
    () => {},
    () => {},
  );

  lockTails.set(name, tail);
  void tail.then(() => {
    if (lockTails.get(name) === tail) {
      lockTails.delete(name);
    }
  });

  return result;
};
