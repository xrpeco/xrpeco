import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import { PROXY_OUTBOX_KEY } from '../lib/outboxKeys.ts';
import { signedOutbox } from '../lib/signedOutbox.ts';
import { storedAtom } from '../lib/storage.ts';
import {
  ANPI_NOTE_MAX,
  ANPI_STATUSES,
  anpiReport,
  CLOCK_SKEW_SECONDS,
  type AnpiFields,
} from '../xrpl/anpi.ts';

// A supporter reports for someone without a phone. The supporter's key signs; the person is named, not keyed.
const PROXY_HEADER = 'xrp.eco/anpi-proxy/v1';
export const PROXY_NAME_MAX = 40;

export const RELATIONS = ['FAMILY', 'FRIEND', 'NEIGHBOR', 'CAREGIVER', 'OTHER'] as const;

export type Relation = (typeof RELATIONS)[number];

export type ProxyAnpiFields = AnpiFields & { name: string; relation: Relation };

export const proxyAnpiMessage = ({ address, at, name, note, relation, status }: ProxyAnpiFields) =>
  [PROXY_HEADER, address, status, String(at), note, name, relation].join('\n');

// Full-width and spacing variants of one name land on the same key; `:` separates the key's parts.
export const nameKey = (name: string) =>
  name
    .normalize('NFKC')
    .replaceAll(/[\s:]+/g, '')
    .toLowerCase();

// A name of only separators would key every such report together, so it is no name.
export const proxyName = v.pipe(
  v.string(),
  v.trim(),
  v.maxLength(PROXY_NAME_MAX),
  v.check((name) => nameKey(name) !== '', 'Enter a name.'),
);

const proxyLines = v.strictTuple([
  v.literal(PROXY_HEADER),
  v.string(),
  v.picklist(ANPI_STATUSES),
  v.pipe(v.string(), v.regex(/^\d{1,15}$/)),
  v.pipe(v.string(), v.maxLength(ANPI_NOTE_MAX)),
  proxyName,
  v.picklist(RELATIONS),
]);

/** `address` is the proxy who signed, never the person reported on. */
export const checkProxyAnpi = (
  report: v.InferOutput<typeof anpiReport>,
  nowUnix: number,
): ProxyAnpiFields | null => {
  const lines = v.safeParse(proxyLines, report.m.split('\n'));

  if (!lines.success) {
    return null;
  }

  const [, address, status, atText, note, name, relation] = lines.output;
  const at = Number(atText);

  if (at > nowUnix + CLOCK_SKEW_SECONDS) {
    return null;
  }

  const signer = verifyMessage({ message: report.m, publicKey: report.k, signature: report.s });

  return signer === address ? { address, at, name, note, relation, status } : null;
};

export const storedProxyReport = v.object({
  address: v.string(),
  at: v.pipe(v.number(), v.description('Unix seconds, as in the signed message.')),
  k: v.string(),
  m: v.string(),
  name: v.string(),
  note: v.string(),
  relation: v.picklist(RELATIONS),
  s: v.string(),
  status: v.picklist(ANPI_STATUSES),
});

export type StoredProxyReport = v.InferOutput<typeof storedProxyReport>;

export const {
  flush: flushProxyAnpi,
  queue: queueProxyAnpi,
  refusedAtom: proxyRefusedAtom,
} = signedOutbox(PROXY_OUTBOX_KEY, '/api/proxy-anpi', anpiReport);

/** Proxy reports still waiting on this device; follows sends live like `anpiOutboxAtom`. */
export const proxyOutboxAtom = storedAtom(PROXY_OUTBOX_KEY, v.array(anpiReport), []);
