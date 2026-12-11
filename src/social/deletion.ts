import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { CLOCK_SKEW_SECONDS } from '../xrpl/anpi.ts';
import { utf8 } from '../xrpl/hex.ts';

// Nothing a person signs (safety report, proxy report, board post) expires; it stays until the same key asks to
// delete it with one of these messages.
const DELETION_KINDS = ['anpi', 'post', 'proxy-anpi'] as const;

export type DeletionKind = (typeof DELETION_KINDS)[number];

const DELETION_HEADER = 'xrp.eco/delete/v1';

/** `id`: the address for `anpi`, the post id for `post`, the person's name for `proxy-anpi`. */
export type DeletionFields = { address: string; at: number; id: string; kind: DeletionKind };

export const deletionBody = v.object({
  k: v.pipe(v.string(), v.maxLength(80)),
  m: v.pipe(v.string(), v.maxLength(400)),
  s: v.pipe(v.string(), v.maxLength(200)),
});

type DeletionRequest = v.InferOutput<typeof deletionBody>;

export const deletionMessage = ({ address, at, id, kind }: DeletionFields): string =>
  [DELETION_HEADER, address, kind, id, String(at)].join('\n');

const deletionLines = v.strictTuple([
  v.literal(DELETION_HEADER),
  v.string(),
  v.picklist(DELETION_KINDS),
  v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  v.pipe(v.string(), v.regex(/^\d{1,15}$/)),
]);

export const checkDeletion = (request: DeletionRequest, nowUnix: number): DeletionFields | null => {
  const lines = v.safeParse(deletionLines, request.m.split('\n'));

  if (!lines.success) {
    return null;
  }

  const [, address, kind, id, atText] = lines.output;
  const at = Number(atText);

  // A deletion is only sent online, right after signing, so it must be fresh both ways.
  if (Math.abs(nowUnix - at) > CLOCK_SKEW_SECONDS) {
    return null;
  }

  // verifyMessage returns undefined on a malformed key or signature instead of throwing.
  const signer = verifyMessage({ message: request.m, publicKey: request.k, signature: request.s });

  return signer === address ? { address, at, id, kind } : null;
};

/**
 * The tombstone's key: salted, so the deletion table never holds the deleted name or address in the clear, yet the
 * route can still refuse an older signed copy (a carried QR, an outbox) that would bring the item back.
 */
export const tombstoneKey = (secret: string, kind: DeletionKind, owner: string, id: string) =>
  bytesToHex(sha256(utf8(`${secret}\n${kind}\n${owner}\n${id}`)));
