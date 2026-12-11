import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import { CLOCK_SKEW_SECONDS } from '../xrpl/anpi.ts';

const AUTHOR_HEADER = 'xrp.eco/author/v1';
const CHOICES = ['public', 'private'] as const;

type AuthorChoice = { address: string; at: number; public: boolean };

export const authorBody = v.object({
  k: v.pipe(v.string(), v.maxLength(80)),
  m: v.pipe(v.string(), v.maxLength(200)),
  s: v.pipe(v.string(), v.maxLength(200)),
});

export const authorMessage = ({ address, at, public: open }: AuthorChoice): string =>
  [AUTHOR_HEADER, address, open ? 'public' : 'private', String(at)].join('\n');

const authorLines = v.strictTuple([
  v.literal(AUTHOR_HEADER),
  v.string(),
  v.picklist(CHOICES),
  v.pipe(v.string(), v.regex(/^\d{1,15}$/)),
]);

/** The signer's choice, or null for a stale, malformed or forged one. Sent online right after signing. */
export const checkAuthorChoice = (
  request: v.InferOutput<typeof authorBody>,
  nowUnix: number,
): AuthorChoice | null => {
  const lines = v.safeParse(authorLines, request.m.split('\n'));

  if (!lines.success) {
    return null;
  }

  const [, address, choice, atText] = lines.output;
  const at = Number(atText);

  if (Math.abs(nowUnix - at) > CLOCK_SKEW_SECONDS) {
    return null;
  }

  const signer = verifyMessage({ message: request.m, publicKey: request.k, signature: request.s });

  return signer === address ? { address, at, public: choice === 'public' } : null;
};
