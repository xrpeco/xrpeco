import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import type { RpcClient } from 'xrp-dev/client';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { POST_OUTBOX_KEY } from '../lib/outboxKeys.ts';
import { PREFECTURES, type Prefecture } from '../lib/prefectures.ts';
import { savedAt } from '../lib/savedRead.ts';
import { signedOutbox } from '../lib/signedOutbox.ts';
import { readAccount } from '../xrpl/account.ts';
import { CLOCK_SKEW_SECONDS } from '../xrpl/anpi.ts';
import { fromHex } from '../xrpl/hex.ts';
import { postTrust } from './moderation.ts';

export const POST_KINDS = ['NEED', 'OFFER', 'INFO', 'SAFE'] as const;

export type PostKind = (typeof POST_KINDS)[number];

const POST_HEADER_V1 = 'xrp.eco/post/v1';
const POST_HEADER = 'xrp.eco/post/v2';
export const POST_BODY_MAX = 280;

export type PostFields = {
  address: string;
  area: string;
  at: number;
  body: string;
  kind: PostKind;
  /** SHA-256 (upper-case hex) of the attached photo's bytes, or '' for none. */
  photo: string;
  prefecture: Prefecture | '';
};

const postReport = v.object({ k: v.string(), m: v.string(), s: v.string() });

export type PostReport = v.InferOutput<typeof postReport>;

// Two decimals is roughly 1 km: enough to find neighbours, too coarse to find a house.
export const coarseArea = (lat: number, lng: number): string =>
  `${lat.toFixed(2)},${lng.toFixed(2)}`;

const areaPattern = /^-?\d{1,2}\.\d{2},-?\d{1,3}\.\d{2}$/;

export const parseArea = (area: string): { lat: number; lng: number } | null => {
  if (!areaPattern.test(area)) {
    return null;
  }

  const [lat, lng] = area.split(',').map(Number);

  return Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? { lat, lng } : null;
};

// The body is the last field, so it may span lines without making the message ambiguous.
export const postMessage = ({
  address,
  area,
  at,
  body,
  kind,
  photo,
  prefecture,
}: PostFields): string =>
  [POST_HEADER, address, kind, String(at), area, prefecture, photo, body].join('\n');

const areaField = v.union([
  v.literal(''),
  v.pipe(
    v.string(),
    v.check((area) => parseArea(area) !== null),
  ),
]);

const atField = v.pipe(v.string(), v.regex(/^\d{1,15}$/));

// v1 posts (no prefecture, no photo) stay verifiable.
const postHeadV1 = v.strictTuple([
  v.literal(POST_HEADER_V1),
  v.string(),
  v.picklist(POST_KINDS),
  atField,
  areaField,
]);

const postHead = v.strictTuple([
  v.literal(POST_HEADER),
  v.string(),
  v.picklist(POST_KINDS),
  atField,
  areaField,
  v.union([v.literal(''), v.picklist(PREFECTURES)]),
  v.union([v.literal(''), v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/))]),
]);

const postBody = v.pipe(v.string(), v.maxLength(POST_BODY_MAX));

export const checkPost = (report: PostReport, nowUnix: number): PostFields | null => {
  const lines = report.m.split('\n');
  const v1 = lines[0] === POST_HEADER_V1;
  const size = v1 ? 5 : 7;

  const head = v1
    ? v.safeParse(postHeadV1, lines.slice(0, size))
    : v.safeParse(postHead, lines.slice(0, size));

  const body = v.safeParse(postBody, lines.slice(size).join('\n'));

  if (!head.success || !body.success || lines.length <= size) {
    return null;
  }

  const [, address, kind, atText, area, prefecture = '', photo = ''] = head.output;
  const at = Number(atText);

  if (at > nowUnix + CLOCK_SKEW_SECONDS) {
    return null;
  }

  // verifyMessage returns undefined on a malformed key or signature instead of throwing.
  const signer = verifyMessage({ message: report.m, publicKey: report.k, signature: report.s });

  return signer === address
    ? { address, area, at, body: body.output, kind, photo, prefecture }
    : null;
};

export const postId = (signature: string): string => bytesToHex(sha256(fromHex(signature)));

/** A staff decision on a reported post (src/social/report.ts). */
export const POST_VERDICTS = ['confirmed', 'dismissed'] as const;

const postView = v.object({
  address: v.string(),
  // The author chose to show their posts together on /board/author/<address>.
  authorPublic: v.optional(v.boolean(), false),
  at: v.number(),
  body: v.string(),
  id: v.string(),
  kind: v.picklist(POST_KINDS),
  lat: v.nullable(v.number()),
  lng: v.nullable(v.number()),
  message: v.string(),
  photo: v.nullable(v.string()),
  prefecture: v.nullable(v.string()),
  publicKey: v.string(),
  // Distinct wallets that reported it, and the staff verdict on those reports.
  reports: v.optional(v.number(), 0),
  signature: v.string(),
  trust: v.optional(postTrust),
  verdict: v.optional(v.nullable(v.picklist(POST_VERDICTS)), null),
});

export type PostView = v.InferOutput<typeof postView>;

// The same check the server ran when it took the post, run again in the browser so the reader need not trust the
// server: a post altered after signing fails here.
export const postSignatureOk = (post: PostView, nowUnix: number) => {
  const fields = checkPost({ k: post.publicKey, m: post.message, s: post.signature }, nowUnix);

  return (
    fields !== null &&
    fields.address === post.address &&
    fields.body === post.body &&
    fields.kind === post.kind &&
    fields.at === post.at
  );
};

// The server refuses reports and photo posts from accounts not open on the ledger; asking first spares a passkey
// prompt that would end in that refusal.
export const signIfAccountOpen = async <T>(
  client: RpcClient,
  address: string,
  sign: () => Promise<T>,
): Promise<T | null> => ((await readAccount(client, address)).status === 'active' ? sign() : null);

type PostQuery = {
  author?: ReadonlyArray<string>;
  /** Only posts signed before this `at` (seconds): the cursor for the next older page. */
  before?: number;
  kind?: PostKind;
  limit?: number;
  near?: string;
  pref?: Prefecture;
};

/** `savedAt`: set when the service worker answered from its saved copy (no connection), the time it was fetched. */
type PostList = { posts: Array<PostView>; savedAt: number | null };

export const fetchPosts = async (query: PostQuery): Promise<PostList> => {
  const params = new URLSearchParams();

  if (query.near) {
    params.set('near', query.near);
  }

  if (query.kind) {
    params.set('kind', query.kind);
  }

  if (query.pref) {
    params.set('pref', query.pref);
  }

  if (query.author) {
    params.set('author', query.author.join(','));
  }

  if (query.before !== undefined) {
    params.set('before', String(query.before));
  }

  if (query.limit !== undefined) {
    params.set('limit', String(query.limit));
  }

  const response = await fetch(`/api/posts?${params}`);

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }

  return { posts: v.parse(v.array(postView), await response.json()), savedAt: savedAt(response) };
};

export const { flush: flushPosts, queue: queuePost } = signedOutbox(
  POST_OUTBOX_KEY,
  '/api/posts',
  postReport,
);
