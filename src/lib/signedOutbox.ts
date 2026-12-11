import * as v from 'valibot';
import { announceQueued, exclusive, readEntries, saveOutbox } from './outbox.ts';
import { storedAtom } from './storage.ts';

type Signed = { s: string };

const REFUSED_KEEP = 20;

// A captive portal answers a POST with 200 and its own page, so the status alone does not say the server has it.
const storedReply = v.object({ ok: v.literal(true) });

/**
 * Signed reports wait on this device until the server has answered them. A 200 that says `ok` (stored) and a 400
 * (refused for good) are final, so the report leaves; any other answer or no connection keeps it for the next time
 * there is signal. A refused report moves to `${key}:refused` (the last 20) instead of vanishing.
 */
export const signedOutbox = <T extends Signed>(
  key: string,
  url: string,
  schema: v.GenericSchema<unknown, T>,
) => {
  const refusedKey = `${key}:refused`;
  const read = (): Array<T> => readEntries(key, schema);

  const write = (reports: ReadonlyArray<T>) => saveOutbox(key, reports);

  let again = false;

  const queue = (report: T) => {
    const reports = read();

    if (!reports.some((r) => r.s === report.s)) {
      write([...reports, report]);
      // A flush already running has read its list; it goes round once more for this one.
      again = true;
      announceQueued();
    }
  };

  const remember = (report: T) => {
    try {
      saveOutbox(
        refusedKey,
        [...readEntries(refusedKey, schema).filter((r) => r.s !== report.s), report].slice(
          -REFUSED_KEEP,
        ),
      );
    } catch {
      // A full disk must not keep a refused report in the outbox, where it would block the ones behind it.
    }
  };

  const sendAll = async (refused: Array<T>) => {
    for (const report of read()) {
      let verdict: 'later' | 'refused' | 'stored';

      try {
        // In order: a later report replaces an earlier one, so they must not arrive out of order.
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        const response = await fetch(url, {
          body: JSON.stringify(report),
          headers: { 'content-type': 'application/json' },
          method: 'POST',
          // A hung request would hold the cross-tab lock and stall every later flush.
          signal: AbortSignal.timeout(15_000),
        });

        if (response.status === 400) {
          verdict = 'refused';
        } else if (response.status === 200 && v.is(storedReply, await response.json())) {
          verdict = 'stored';
        } else {
          verdict = 'later';
        }
      } catch {
        // No connection, a timeout, or a 200 that is not JSON (a captive portal): the report stays.
        return;
      }

      if (verdict === 'later') {
        continue;
      }

      if (verdict === 'refused') {
        // Kept first, so a crash between the two writes cannot lose it.
        remember(report);
        refused.push(report);
      }

      write(read().filter((r) => r.s !== report.s));
    }
  };

  /**
   * `refused`: reports the server answered 400 (invalid, or deleted by their signer) during this flush; they left the
   * outbox and will never be stored. `waiting`: how many still wait for signal or a server that answers.
   */
  let inFlight: Promise<{ refused: Array<T>; waiting: number }> | null = null;

  const flush = (): Promise<{ refused: Array<T>; waiting: number }> => {
    if (inFlight) {
      return inFlight;
    }

    const run = exclusive(key, async () => {
      const refused: Array<T> = [];

      do {
        again = false;
        await sendAll(refused);
      } while (again);

      return { refused, waiting: read().length };
    });

    inFlight = run.finally(() => {
      inFlight = null;
    });

    return inFlight;
  };

  /** Refused reports kept on this device, so the page that signed one can still say it never reached the server. */
  const refusedAtom = storedAtom(refusedKey, v.array(schema), []);

  return { flush, queue, refusedAtom };
};
