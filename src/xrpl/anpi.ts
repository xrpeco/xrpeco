import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import { ANPI_OUTBOX_KEY } from '../lib/outboxKeys.ts';
import { signedOutbox } from '../lib/signedOutbox.ts';
import { storedAtom } from '../lib/storage.ts';

export const ANPI_STATUSES = ['SAFE', 'NEED_HELP', 'EVACUATED'] as const;

export type AnpiStatus = (typeof ANPI_STATUSES)[number];

const ANPI_HEADER = 'xrp.eco/anpi/v1';
export const ANPI_NOTE_MAX = 60;

/** How far a signed `at` may run ahead of this clock; every signed-message check uses it. */
export const CLOCK_SKEW_SECONDS = 600;

// Past the skew but within this, a report is only early: the sender's clock runs fast, and the report becomes valid
// by itself once ours catches up.
const CLOCK_AHEAD_SECONDS = 2 * 86_400;

export type AnpiFields = { address: string; at: number; note: string; status: AnpiStatus };

export const anpiReport = v.object({ k: v.string(), m: v.string(), s: v.string() });

export type AnpiReport = v.InferOutput<typeof anpiReport>;

export const anpiMessage = ({ address, at, note, status }: AnpiFields): string =>
  [ANPI_HEADER, address, status, String(at), note].join('\n');

const anpiLines = v.strictTuple([
  v.literal(ANPI_HEADER),
  v.string(),
  v.picklist(ANPI_STATUSES),
  v.pipe(v.string(), v.regex(/^\d{1,15}$/)),
  v.pipe(v.string(), v.maxLength(ANPI_NOTE_MAX)),
]);

export const checkAnpi = (report: AnpiReport, nowUnix: number): AnpiFields | null => {
  const lines = v.safeParse(anpiLines, report.m.split('\n'));

  if (!lines.success) {
    return null;
  }

  const [, address, status, atText, note] = lines.output;
  const at = Number(atText);

  if (at > nowUnix + CLOCK_SKEW_SECONDS) {
    return null;
  }

  // verifyMessage swallows its own errors and returns undefined, so a malformed key or signature cannot throw here.
  const signer = verifyMessage({ message: report.m, publicKey: report.k, signature: report.s });

  return signer === address ? { address, at, note, status } : null;
};

/**
 * True when `check` refuses `report` only because its `at` is ahead of this clock. The route answers 425 for it, so
 * the sender keeps the report and tries again instead of dropping it as invalid.
 */
export const isClockAhead = <Report>(
  check: (report: Report, nowUnix: number) => object | null,
  report: Report,
  nowUnix: number,
) => check(report, nowUnix) === null && check(report, nowUnix + CLOCK_AHEAD_SECONDS) !== null;

export const {
  flush: flushAnpi,
  queue: queueAnpi,
  refusedAtom: anpiRefusedAtom,
} = signedOutbox(ANPI_OUTBOX_KEY, '/api/anpi', anpiReport);

/** Reports still waiting on this device; the outbox's writes notify it, so it follows sends live. */
export const anpiOutboxAtom = storedAtom(ANPI_OUTBOX_KEY, v.array(anpiReport), []);
