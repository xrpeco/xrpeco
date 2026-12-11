import * as v from 'valibot';
import { verifyMessage } from 'xrp-dev/auth';
import { ClientError, type RpcClient, submitAndWait } from 'xrp-dev/client';
import { decode, signerMatchesAccount, type TxJson, verifyTransaction } from 'xrp-dev/codec';
import { bytesToHex, sha256 } from 'xrp-dev/crypto';
import type { JsonRecord } from 'xrp-dev/x402';
import { fromBase64Url, toBase64Url, utf8 } from '../xrpl/hex.ts';
import { PARTIAL_PAYMENT } from '../xrpl/offline.ts';
import { classicAddress, txHash } from '../xrpl/schemas.ts';
import type { MppStore } from './paymentStore.ts';

export const MPP_NETWORKS = ['mainnet', 'testnet', 'devnet'] as const;
export type MppNetwork = (typeof MPP_NETWORKS)[number];

export const HEADER_WWW_AUTHENTICATE = 'WWW-Authenticate';
export const HEADER_AUTHORIZATION = 'Authorization';
export const HEADER_PAYMENT_RECEIPT = 'Payment-Receipt';

const DEFAULT_CHALLENGE_TTL_MS = 5 * 60 * 1000;
const DEFAULT_REPLAY_TTL_MS = 24 * 60 * 60 * 1000;

// All-or-nothing replay claims: a retry after a definitive failure must not stay locked out by a half-claimed set.
const claimAll = async (store: MppStore, network: string, keys: ReadonlyArray<string>) => {
  const claimed: Array<string> = [];

  for (const key of keys) {
    if (!(await store.claimReplay(network, key, DEFAULT_REPLAY_TTL_MS))) {
      await releaseClaims(store, network, claimed);

      return false;
    }

    claimed.push(key);
  }

  return true;
};

const releaseClaims = async (store: MppStore, network: string, keys: ReadonlyArray<string>) => {
  for (const key of keys) {
    await store.releaseReplay(network, key);
  }
};

export type MppIssuedCurrency = {
  currency: string;
  issuer: string;
};

export type MppMptCurrency = {
  mpt_issuance_id: string;
};

export type MppCurrency = 'XRP' | MppIssuedCurrency | MppMptCurrency;

const issuedCurrencySchema = v.object({
  currency: v.pipe(v.string(), v.minLength(3), v.maxLength(40)),
  issuer: classicAddress,
});

const mptCurrencySchema = v.object({
  mpt_issuance_id: v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]{48}$/)),
});

/** Serializes an XRPL currency for the MPP Challenge `request.currency` wire field. */
export const serializeMppCurrency = (currency: MppCurrency): string =>
  currency === 'XRP' ? 'XRP' : JSON.stringify(currency);

/** Parses `request.currency` back into `'XRP'`, issued currency (`{ currency, issuer }`), or MPT (`{ mpt_issuance_id }`). */
export const parseMppCurrency = (raw: string): MppCurrency | null => {
  if (raw === 'XRP') {
    return 'XRP';
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (v.is(issuedCurrencySchema, parsed)) {
      return parsed;
    }

    if (v.is(mptCurrencySchema, parsed)) {
      return { mpt_issuance_id: parsed.mpt_issuance_id.toUpperCase() };
    }
  } catch {
    return null;
  }

  return null;
};

export type MppChargeRequest = {
  amount: string;
  currency: string;
  description?: string;
  externalId?: string;
  methodDetails: {
    destinationTag?: number;
    invoiceId?: string;
    network: MppNetwork;
    sourceTag?: number;
  };
  recipient: string;
};

export type MppSessionRequest = {
  amount: string;
  currency: 'XRP';
  description?: string;
  methodDetails: {
    channelId?: string;
    minSettleDelay?: number;
    network: MppNetwork;
  };
  recipient: string;
};

export type MppIntent = 'charge' | 'session';

export type MppChallenge = {
  description?: string;
  digest?: string;
  expires: string;
  header?: string;
  id: string;
  intent: MppIntent;
  method: 'xrpl';
  opaque?: string;
  realm: string;
  request: string;
};

export type MppChargePayload =
  | { blob: string; type: 'transaction' }
  | { hash: string; type: 'hash' }
  | { publicKey: string; signature: string; type: 'proof' };
export type MppSessionPayload = {
  channelId: string;
  cumulative: string;
  signature: string;
  type: 'voucher';
};

export type MppCredential<P = MppChargePayload | MppSessionPayload> = {
  challenge: MppChallenge;
  payload: P;
  source?: string;
};

export type MppReceipt = {
  channelId?: string;
  cumulative?: string;
  ledgerIndex?: number;
  method: 'xrpl';
  reference: string;
  status: 'success';
  timestamp: string;
  txHash?: string;
};

export type MppProblemCode =
  | 'invalid-challenge'
  | 'malformed-credential'
  | 'method-unsupported'
  | 'payment-expired'
  | 'payment-insufficient'
  | 'payment-required'
  | 'verification-failed';

export type XrplMppErrorCode =
  | 'CHANNEL_CLOSING'
  | 'CHANNEL_EXHAUSTED'
  | 'CHANNEL_EXPIRED'
  | 'CHANNEL_NOT_FOUND'
  | 'CHANNEL_SETTLE_DELAY_TOO_SHORT'
  | 'DESTINATION_PERMISSION_DENIED'
  | 'INSUFFICIENT_FUNDS'
  | 'INVALID_SIGNATURE'
  | 'MPT_NOT_AUTHORIZED'
  | 'NETWORK_MISMATCH'
  | 'PAYMENT_INSUFFICIENT'
  | 'PAYMENT_PATH_FAILED'
  | 'REPLAY_DETECTED'
  | 'SUBMISSION_FAILED';

export type MppProblem = {
  code?: XrplMppErrorCode;
  detail: string;
  status: 402;
  title: string;
  type: `https://paymentauth.org/problems/${MppProblemCode}`;
};

const PROBLEM_TITLES: Record<MppProblemCode, string> = {
  'invalid-challenge': 'Invalid Payment Challenge',
  'malformed-credential': 'Malformed Payment Credential',
  'method-unsupported': 'Unsupported Payment Method',
  'payment-expired': 'Payment Challenge Expired',
  'payment-insufficient': 'Insufficient Payment Amount',
  'payment-required': 'Payment Required',
  'verification-failed': 'Payment Verification Failed',
};

export const makeMppProblem = (
  problem: MppProblemCode,
  detail: string,
  code?: XrplMppErrorCode,
): MppProblem => {
  const body: MppProblem = {
    detail,
    status: 402,
    title: PROBLEM_TITLES[problem],
    type: `https://paymentauth.org/problems/${problem}`,
  };

  if (code) {
    body.code = code;
  }

  return body;
};

export type MappedLedgerError = {
  code: XrplMppErrorCode;
  problem: MppProblemCode;
};

/** Maps XRPL ledger engine/transaction result codes into structured MPP error codes. */
export const mapXrplLedgerError = (resultCode: string): MappedLedgerError => {
  if (resultCode === 'tecPATH_DRY' || resultCode === 'tecNO_LINE' || resultCode === 'tecFROZEN') {
    return { code: 'PAYMENT_PATH_FAILED', problem: 'verification-failed' };
  }

  if (resultCode === 'tecNO_PERMISSION') {
    return { code: 'DESTINATION_PERMISSION_DENIED', problem: 'verification-failed' };
  }

  if (resultCode === 'tecUNFUNDED_PAYMENT' || resultCode === 'tecINSUFFICIENT_FUNDS') {
    return { code: 'INSUFFICIENT_FUNDS', problem: 'payment-insufficient' };
  }

  if (resultCode === 'tecNO_AUTH') {
    return { code: 'MPT_NOT_AUTHORIZED', problem: 'verification-failed' };
  }

  return { code: 'SUBMISSION_FAILED', problem: 'verification-failed' };
};

/** Deterministic JCS-style canonical JSON serialization (sorted keys recursively). */
export const canonicalJson = (value: unknown): string => {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }

  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalJson(item)).join(',')}]`;
  }

  const entries = Object.entries(value)
    .filter(([, entryValue]) => entryValue !== undefined)
    .toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));

  return `{${entries.map(([key, entryValue]) => `${JSON.stringify(key)}:${canonicalJson(entryValue)}`).join(',')}}`;
};

const encodeB64Json = (value: unknown) => toBase64Url(utf8(canonicalJson(value)));

const parseB64Json = <T>(encoded: string, schema: v.GenericSchema<unknown, T>): T | null => {
  try {
    const bytes = fromBase64Url(encoded);
    const parsed = v.safeParse(schema, JSON.parse(new TextDecoder().decode(bytes)));

    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
};

/** 256-bit XRPL InvoiceID bound to an MPP Challenge ID (64 uppercase hex). */
export const challengeInvoiceId = (challengeId: string): string =>
  bytesToHex(sha256(utf8(`mpp:xrpl:invoice:${challengeId}`)));

/** Computes an RFC 9530 SHA-256 `Content-Digest` header value (`sha-256=:<base64>:`) for binding POST bodies. */
export const computeContentDigest = (body: string | Uint8Array): string => {
  const bytes = typeof body === 'string' ? utf8(body) : body;
  const digest = sha256(bytes);
  let binary = '';

  for (const byte of digest) {
    binary += String.fromCharCode(byte);
  }

  return `sha-256=:${btoa(binary)}:`;
};

/** Domain-separated message signed for a Zero-Dollar (`amount: "0"`) MPP payer identity proof. */
export const identityProofMessage = (challengeId: string): string =>
  `mpp:xrpl:proof:${challengeId}`;
const textBytes = (value: string): Uint8Array<ArrayBuffer> => new TextEncoder().encode(value);

const hmacSha256 = async (secret: string, input: string): Promise<string> => {
  const key = await crypto.subtle.importKey(
    'raw',
    textBytes(secret),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, textBytes(input));

  return toBase64Url(new Uint8Array(sig));
};

const constantTimeEqual = (a: string, b: string): boolean => {
  if (a.length !== b.length) {
    return false;
  }

  let diff = 0;

  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }

  return diff === 0;
};

// Binding order per https://mpp.dev/protocol/challenges#challenge-binding
const challengeBindingInput = (fields: Omit<MppChallenge, 'description' | 'id'>): string => {
  const parts = [
    fields.realm,
    fields.method,
    fields.intent,
    fields.request,
    fields.expires ?? '',
    fields.digest ?? '',
  ];

  if (fields.header !== undefined) {
    parts.push(fields.header);
  }

  parts.push(fields.opaque ?? '');

  return parts.join('|');
};

export const createMppChallenge = async ({
  description,
  digest,
  header,
  intent,
  now = Date.now(),
  opaque,
  realm,
  request,
  secret,
  ttlMs = DEFAULT_CHALLENGE_TTL_MS,
}: {
  description?: string;
  digest?: string;
  header?: string;
  intent: MppIntent;
  now?: number;
  opaque?: JsonRecord;
  realm: string;
  request: MppChargeRequest | MppSessionRequest;
  secret: string;
  ttlMs?: number;
}): Promise<MppChallenge> => {
  const encodedRequest = encodeB64Json(request);
  const encodedOpaque = opaque ? encodeB64Json(opaque) : undefined;
  const expires = new Date(now + ttlMs).toISOString();

  const base: Omit<MppChallenge, 'description' | 'id'> = {
    expires,
    intent,
    method: 'xrpl',
    realm,
    request: encodedRequest,
  };

  if (digest !== undefined) {
    base.digest = digest;
  }

  if (header !== undefined) {
    base.header = header;
  }

  if (encodedOpaque !== undefined) {
    base.opaque = encodedOpaque;
  }

  const id = await hmacSha256(secret, challengeBindingInput(base));
  const challenge: MppChallenge = { ...base, id };

  if (description !== undefined) {
    challenge.description = description;
  }

  return challenge;
};

export const verifyMppChallengeBinding = async (
  challenge: MppChallenge,
  secret: string,
): Promise<boolean> => {
  const expected = await hmacSha256(secret, challengeBindingInput(challenge));

  return constantTimeEqual(challenge.id, expected);
};

const quoteParam = (value: string) =>
  `"${value.replaceAll('\\', String.raw`\\`).replaceAll('"', String.raw`\"`)}"`;

/** Formats a Challenge as an HTTP `WWW-Authenticate: Payment ...` header value. */
export const formatWwwAuthenticate = (challenge: MppChallenge): string => {
  const entries: Array<[string, string]> = [
    ['id', challenge.id],
    ['realm', challenge.realm],
    ['method', challenge.method],
    ['intent', challenge.intent],
    ['request', challenge.request],
    ['expires', challenge.expires],
  ];

  if (challenge.description !== undefined) {
    entries.push(['description', challenge.description]);
  }

  if (challenge.digest !== undefined) {
    entries.push(['digest', challenge.digest]);
  }

  if (challenge.header !== undefined) {
    entries.push(['header', challenge.header]);
  }

  if (challenge.opaque !== undefined) {
    entries.push(['opaque', challenge.opaque]);
  }

  return `Payment ${entries.map(([key, value]) => `${key}=${quoteParam(value)}`).join(', ')}`;
};

const challengeSchema = v.object({
  description: v.optional(v.string()),
  digest: v.optional(v.string()),
  expires: v.string(),
  header: v.optional(v.string()),
  id: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
  intent: v.picklist(['charge', 'session']),
  method: v.literal('xrpl'),
  opaque: v.optional(v.string()),
  realm: v.pipe(v.string(), v.minLength(1), v.maxLength(256)),
  request: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
});

/** Parses an HTTP `WWW-Authenticate: Payment ...` header back into a validated MppChallenge. */
export const parseWwwAuthenticate = (headerValue: string | null): MppChallenge | null => {
  if (!headerValue || !/^Payment\s+/i.test(headerValue)) {
    return null;
  }

  const body = headerValue.replace(/^Payment\s+/i, '');
  const params: Record<string, string> = {};
  const pattern = /([a-z][a-z0-9_-]*)=(?:"((?:[^"\\]|\\.)*)"|([^\s,]+))/gi;

  for (const match of body.matchAll(pattern)) {
    const key = match[1]?.toLowerCase();
    const raw = match[2] !== undefined ? match[2].replaceAll(/\\(.)/g, '$1') : match[3];

    if (key && raw !== undefined) {
      params[key] = raw;
    }
  }

  const parsed = v.safeParse(challengeSchema, params);

  return parsed.success ? parsed.output : null;
};

export const encodeMppCredential = <P>(credential: MppCredential<P>): string =>
  `Payment ${encodeB64Json(credential)}`;

const chargePayloadSchema = v.variant('type', [
  v.object({
    blob: v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]+$/), v.maxLength(8000)),
    type: v.literal('transaction'),
  }),
  v.object({
    hash: txHash,
    type: v.literal('hash'),
  }),
  v.object({
    publicKey: v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]{66}$/)),
    signature: v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]+$/), v.maxLength(256)),
    type: v.literal('proof'),
  }),
]);

const sessionPayloadSchema = v.object({
  channelId: txHash,
  cumulative: v.pipe(v.string(), v.regex(/^[1-9]\d*$/), v.maxLength(24)),
  signature: v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]+$/), v.maxLength(256)),
  type: v.literal('voucher'),
});

const credentialSchema = v.object({
  challenge: challengeSchema,
  payload: v.union([chargePayloadSchema, sessionPayloadSchema]),
  source: v.optional(v.string()),
});

export const parseMppAuthorization = (headerValue: string | null): MppCredential | null => {
  if (!headerValue || !/^Payment\s+/i.test(headerValue)) {
    return null;
  }

  const token = headerValue.replace(/^Payment\s+/i, '').trim();

  if (!token || token.length > 16_384) {
    return null;
  }

  return parseB64Json(token, credentialSchema);
};

export const encodeMppReceipt = (receipt: MppReceipt): string => encodeB64Json(receipt);

const receiptSchema = v.object({
  channelId: v.optional(txHash),
  cumulative: v.optional(v.string()),
  ledgerIndex: v.optional(v.number()),
  method: v.literal('xrpl'),
  reference: v.string(),
  status: v.literal('success'),
  timestamp: v.string(),
  txHash: v.optional(txHash),
});

export const decodeMppReceipt = (headerValue: string | null): MppReceipt | null => {
  if (!headerValue) {
    return null;
  }

  return parseB64Json(headerValue.trim(), receiptSchema);
};

const chargeRequestSchema = v.object({
  amount: v.pipe(v.string(), v.minLength(1), v.maxLength(40)),
  currency: v.pipe(v.string(), v.minLength(1), v.maxLength(200)),
  description: v.optional(v.string()),
  externalId: v.optional(v.string()),
  methodDetails: v.object({
    destinationTag: v.optional(v.number()),
    invoiceId: v.optional(v.string()),
    network: v.picklist(MPP_NETWORKS),
    sourceTag: v.optional(v.number()),
  }),
  recipient: classicAddress,
});

export const decodeMppChargeRequest = (encoded: string): MppChargeRequest | null =>
  parseB64Json(encoded, chargeRequestSchema);

/** Exact decimal normalization (no floating-point precision loss) for IOU value equality. */
const normalizeDecimal = (raw: string): string | null => {
  const match = /^(\d+)(?:\.(\d+))?$/.exec(raw.trim());

  if (!match) {
    return null;
  }

  const whole = match[1]!.replace(/^0+(?=\d)/, '');
  const frac = (match[2] ?? '').replace(/0+$/, '');

  return frac.length > 0 ? `${whole}.${frac}` : whole;
};

const txBoundsSchema = v.object({
  Fee: v.pipe(v.string(), v.regex(/^\d+$/)),
  LastLedgerSequence: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
});

const iouAmountSchema = v.object({
  currency: v.string(),
  issuer: classicAddress,
  value: v.string(),
});

const mptAmountSchema = v.object({
  mpt_issuance_id: v.string(),
  value: v.pipe(v.string(), v.regex(/^\d+$/)),
});

export type ChargeTxCheck =
  | { ok: true; payer: string }
  | { code?: XrplMppErrorCode; detail: string; ok: false; problem: MppProblemCode };

/**
 * Validates decoded Payment transaction fields against expected recipient, currency (XRP / IOU / MPT), exact amount,
 * and Challenge-bound InvoiceID.
 */
export const verifyChargeTxFields = (
  tx: TxJson,
  expected: {
    amount: string;
    currency: MppCurrency;
    destinationTag?: number;
    invoiceId: string;
    recipient: string;
    requireLastLedgerSequence: boolean;
  },
): ChargeTxCheck => {
  if (
    tx.TransactionType !== 'Payment' ||
    tx.Destination !== expected.recipient ||
    tx.Delegate !== undefined ||
    tx.AccountTxnID !== undefined
  ) {
    return {
      detail: 'Transaction is not a direct Payment to the configured recipient.',
      ok: false,
      problem: 'verification-failed',
    };
  }

  if (expected.destinationTag !== undefined && tx.DestinationTag !== expected.destinationTag) {
    return {
      detail: 'Transaction DestinationTag does not match the Challenge.',
      ok: false,
      problem: 'verification-failed',
    };
  }

  if (tx.InvoiceID !== expected.invoiceId) {
    return {
      detail: 'Transaction InvoiceID is not bound to this Challenge.',
      ok: false,
      problem: 'invalid-challenge',
    };
  }

  const bounds = v.safeParse(txBoundsSchema, tx);

  if (
    !bounds.success ||
    BigInt(bounds.output.Fee) < 10n ||
    (expected.requireLastLedgerSequence && bounds.output.LastLedgerSequence === undefined)
  ) {
    return {
      detail: 'Transaction Fee or LastLedgerSequence is missing or invalid.',
      ok: false,
      problem: 'verification-failed',
    };
  }

  if ((Number(tx.Flags ?? 0) & PARTIAL_PAYMENT) !== 0) {
    return {
      detail: 'Partial payments are not accepted for exact MPP charges.',
      ok: false,
      problem: 'payment-insufficient',
    };
  }

  if (expected.currency === 'XRP') {
    if (
      tx.Amount !== expected.amount ||
      tx.SendMax !== undefined ||
      tx.DeliverMin !== undefined ||
      tx.Paths !== undefined
    ) {
      return {
        detail: 'XRP payment amount or path fields do not match the Challenge.',
        ok: false,
        problem: 'payment-insufficient',
      };
    }
  } else if ('issuer' in expected.currency) {
    const parsedAmount = v.safeParse(iouAmountSchema, tx.Amount);
    const wantValue = normalizeDecimal(expected.amount);
    const gotValue = parsedAmount.success ? normalizeDecimal(parsedAmount.output.value) : null;

    if (
      !parsedAmount.success ||
      parsedAmount.output.currency !== expected.currency.currency ||
      parsedAmount.output.issuer !== expected.currency.issuer ||
      !wantValue ||
      gotValue !== wantValue
    ) {
      return {
        detail: 'Issued currency amount, code, or issuer does not match the Challenge.',
        ok: false,
        problem: 'payment-insufficient',
      };
    }
  } else {
    const parsedAmount = v.safeParse(mptAmountSchema, tx.Amount);

    if (
      !parsedAmount.success ||
      parsedAmount.output.mpt_issuance_id.toUpperCase() !==
        expected.currency.mpt_issuance_id.toUpperCase() ||
      BigInt(parsedAmount.output.value) !== BigInt(expected.amount)
    ) {
      return {
        detail: 'MPT issuance ID or amount does not match the Challenge.',
        ok: false,
        problem: 'payment-insufficient',
      };
    }
  }

  if (typeof tx.Account !== 'string' || !v.is(classicAddress, tx.Account)) {
    return {
      detail: 'Transaction Account is missing or invalid.',
      ok: false,
      problem: 'verification-failed',
    };
  }

  return { ok: true, payer: tx.Account };
};

export type MppChargeConfig = {
  amount: string;
  client: RpcClient;
  currency?: MppCurrency;
  description?: string;
  destinationTag?: number;
  /** Optional RFC 9530 Content-Digest (`sha-256=:<base64>:`) to bind a POST request body to the Challenge. */
  digest?: string;
  /** Optional `Idempotency-Key` header for safe non-idempotent POST retries. */
  idempotencyKey?: string;
  network: MppNetwork;
  now?: () => number;
  realm: string;
  recipient: string;
  secret: string;
  store: MppStore;
};

export type MppChargeOutcome =
  | { ok: true; payer: string; receipt: MppReceipt; receiptHeader: string }
  | { challenge: MppChallenge; ok: false; problem: MppProblem; wwwAuthenticate: string };

const txLookupSchema = v.object({
  ledger_index: v.optional(v.number()),
  meta: v.optional(
    v.object({
      TransactionResult: v.optional(v.string()),
      delivered_amount: v.optional(v.union([v.string(), iouAmountSchema])),
    }),
  ),
  tx_json: v.optional(v.custom<TxJson>((input) => typeof input === 'object' && input !== null)),
  validated: v.optional(v.boolean()),
});

// What the ledger says actually moved: `Amount` alone can hide a partial fill, a path payment or an issuer's fee.
const deliveredMatches = (
  delivered: string | v.InferOutput<typeof iouAmountSchema> | undefined,
  expected: { amount: string; currency: MppCurrency },
): boolean => {
  if (delivered === undefined) {
    return false;
  }

  if (expected.currency === 'XRP') {
    return typeof delivered === 'string' && delivered === expected.amount;
  }

  if ('issuer' in expected.currency) {
    const parsed = v.safeParse(iouAmountSchema, delivered);
    const wantValue = normalizeDecimal(expected.amount);

    return (
      parsed.success &&
      parsed.output.currency === expected.currency.currency &&
      parsed.output.issuer === expected.currency.issuer &&
      wantValue !== null &&
      normalizeDecimal(parsed.output.value) === wantValue
    );
  }

  return (
    typeof delivered === 'string' &&
    /^\d+$/.test(delivered) &&
    BigInt(delivered) === BigInt(expected.amount)
  );
};

/**
 * Verifies and settles an MPP `xrpl` `charge` Credential (both Pull mode signed blobs and Push mode validated hashes).
 * Server holds NO signing key.
 */
export const verifyMppCharge = async (
  authorizationHeader: string | null,
  config: MppChargeConfig,
): Promise<MppChargeOutcome> => {
  const now = config.now ?? (() => Date.now());
  const currency = config.currency ?? 'XRP';
  const serializedCurrency = serializeMppCurrency(currency);

  const freshChallenge = async (
    problem: MppProblemCode,
    detail: string,
    code?: XrplMppErrorCode,
  ): Promise<MppChargeOutcome> => {
    const methodDetails: MppChargeRequest['methodDetails'] = { network: config.network };

    if (config.destinationTag !== undefined) {
      methodDetails.destinationTag = config.destinationTag;
    }

    const request: MppChargeRequest = {
      amount: config.amount,
      currency: serializedCurrency,
      methodDetails,
      recipient: config.recipient,
    };

    if (config.description !== undefined) {
      request.description = config.description;
    }

    const challenge = await createMppChallenge({
      description: config.description,
      digest: config.digest,
      intent: 'charge',
      now: now(),
      realm: config.realm,
      request,
      secret: config.secret,
    });

    return {
      challenge,
      ok: false,
      problem: makeMppProblem(problem, detail, code),
      wwwAuthenticate: formatWwwAuthenticate(challenge),
    };
  };

  if (!authorizationHeader) {
    return freshChallenge('payment-required', 'Payment is required to access this resource.');
  }

  const credential = parseMppAuthorization(authorizationHeader);

  if (!credential || credential.challenge.intent !== 'charge') {
    return freshChallenge(
      'malformed-credential',
      'Authorization header is not a valid XRPL charge Payment credential.',
    );
  }

  if (credential.payload.type === 'voucher') {
    return freshChallenge(
      'malformed-credential',
      'Charge intent requires a transaction blob (pull) or transaction hash (push).',
    );
  }

  const validBinding = await verifyMppChallengeBinding(credential.challenge, config.secret);

  if (!validBinding || credential.challenge.realm !== config.realm) {
    return freshChallenge('invalid-challenge', 'Challenge signature or realm is invalid.');
  }

  if (config.digest !== undefined && credential.challenge.digest !== config.digest) {
    return freshChallenge(
      'invalid-challenge',
      'Request body digest does not match the Challenge digest.',
    );
  }

  const expiresMs = Date.parse(credential.challenge.expires);

  if (!Number.isFinite(expiresMs) || expiresMs <= now()) {
    return freshChallenge('payment-expired', 'Payment Challenge has expired.');
  }

  const decodedReq = decodeMppChargeRequest(credential.challenge.request);

  if (!decodedReq) {
    return freshChallenge('invalid-challenge', 'Challenge request payload is unreadable.');
  }

  if (decodedReq.methodDetails.network !== config.network) {
    return freshChallenge(
      'invalid-challenge',
      `Challenge network (${decodedReq.methodDetails.network}) does not match server network (${config.network}).`,
      'NETWORK_MISMATCH',
    );
  }

  // Server configuration is authoritative: prevent cross-route challenge reuse.
  if (
    decodedReq.recipient !== config.recipient ||
    decodedReq.amount !== config.amount ||
    decodedReq.currency !== serializedCurrency ||
    decodedReq.methodDetails.destinationTag !== config.destinationTag
  ) {
    return freshChallenge(
      'invalid-challenge',
      'Challenge parameters do not match this route configuration.',
    );
  }

  // Zero-Dollar Identity Proof (`amount: "0"`): authenticates the payer's XRPL address without an on-ledger fee.
  if (credential.payload.type === 'proof') {
    if (config.amount !== '0') {
      return freshChallenge(
        'payment-insufficient',
        'Zero-dollar identity proof is only accepted when the route amount is 0.',
      );
    }

    const signer = verifyMessage({
      message: identityProofMessage(credential.challenge.id),
      publicKey: credential.payload.publicKey,
      signature: credential.payload.signature,
    });

    if (!signer) {
      return freshChallenge(
        'verification-failed',
        'Identity proof signature failed verification.',
        'INVALID_SIGNATURE',
      );
    }

    if (credential.source && credential.source !== signer) {
      return freshChallenge(
        'verification-failed',
        'Credential source does not match the proof signer address.',
        'INVALID_SIGNATURE',
      );
    }

    const proofKey = config.idempotencyKey
      ? `idemp:${config.idempotencyKey}`
      : `proof:${credential.challenge.id}`;
    const claimed = await config.store.claimReplay(config.network, proofKey, DEFAULT_REPLAY_TTL_MS);

    if (!claimed) {
      return freshChallenge(
        'invalid-challenge',
        'This identity proof or idempotency key has already been used.',
        'REPLAY_DETECTED',
      );
    }

    const receipt: MppReceipt = {
      method: 'xrpl',
      reference: credential.challenge.id,
      status: 'success',
      timestamp: new Date(now()).toISOString(),
    };

    return {
      ok: true,
      payer: signer,
      receipt,
      receiptHeader: encodeMppReceipt(receipt),
    };
  }

  const expectedInvoiceId = challengeInvoiceId(credential.challenge.id);

  if (credential.payload.type === 'transaction') {
    const { blob } = credential.payload;
    let decodedTx: TxJson;

    try {
      decodedTx = decode(blob);
    } catch {
      return freshChallenge(
        'malformed-credential',
        'Signed transaction blob could not be decoded.',
      );
    }

    if (!verifyTransaction(blob) || !signerMatchesAccount(blob)) {
      return freshChallenge(
        'verification-failed',
        'Transaction signature verification failed.',
        'INVALID_SIGNATURE',
      );
    }

    const fieldCheck = verifyChargeTxFields(decodedTx, {
      amount: config.amount,
      currency,
      destinationTag: config.destinationTag,
      invoiceId: expectedInvoiceId,
      recipient: config.recipient,
      requireLastLedgerSequence: true,
    });

    if (!fieldCheck.ok) {
      return freshChallenge(fieldCheck.problem, fieldCheck.detail, fieldCheck.code);
    }

    const pendingClaims = [
      `challenge:${credential.challenge.id}`,
      ...(config.idempotencyKey ? [`idemp:${config.idempotencyKey}`] : []),
    ];

    if (!(await claimAll(config.store, config.network, pendingClaims))) {
      return freshChallenge(
        'invalid-challenge',
        'This Challenge or Idempotency-Key has already been used.',
        'REPLAY_DETECTED',
      );
    }

    try {
      const result = await submitAndWait(config.client, blob);

      if (result.transaction_result !== 'tesSUCCESS') {
        await releaseClaims(config.store, config.network, pendingClaims);
        const mapped = mapXrplLedgerError(result.transaction_result);

        return await freshChallenge(
          mapped.problem,
          `Ledger rejected payment with ${result.transaction_result}.`,
          mapped.code,
        );
      }

      const ledgerIndex =
        typeof result.tx.ledger_index === 'number' ? result.tx.ledger_index : undefined;
      const receipt: MppReceipt = {
        method: 'xrpl',
        reference: result.hash,
        status: 'success',
        timestamp: new Date(now()).toISOString(),
        txHash: result.hash,
      };

      if (ledgerIndex !== undefined) {
        receipt.ledgerIndex = ledgerIndex;
      }

      return {
        ok: true,
        payer: fieldCheck.payer,
        receipt,
        receiptHeader: encodeMppReceipt(receipt),
      };
    } catch (error) {
      // A timeout after submit may still settle on-ledger; keep the replay claim so a second blob cannot double-settle.
      if (!(error instanceof ClientError && error.reason === 'timeout')) {
        await releaseClaims(config.store, config.network, pendingClaims);
      }

      const detail = error instanceof Error ? error.message : String(error);

      return freshChallenge('verification-failed', detail, 'SUBMISSION_FAILED');
    }
  }

  // Push mode: client broadcast the Payment itself and presents the tx hash. InvoiceID binding is mandatory.
  const hash = credential.payload.hash.toUpperCase();
  let rawTx: unknown;

  try {
    rawTx = await config.client.request('tx', {
      binary: false,
      transaction: hash,
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);

    return freshChallenge('verification-failed', detail, 'SUBMISSION_FAILED');
  }
  const parsedLookup = v.safeParse(txLookupSchema, rawTx);

  if (!parsedLookup.success || parsedLookup.output.validated !== true) {
    return freshChallenge(
      'verification-failed',
      'Transaction is not yet validated on the ledger.',
      'SUBMISSION_FAILED',
    );
  }

  const txResult = parsedLookup.output.meta?.TransactionResult;

  if (txResult !== 'tesSUCCESS') {
    const mapped = mapXrplLedgerError(txResult ?? 'unknown');

    return freshChallenge(
      mapped.problem,
      `Transaction did not succeed on the ledger (${txResult ?? 'unknown'}).`,
      mapped.code,
    );
  }

  const txBody: TxJson =
    parsedLookup.output.tx_json ??
    (typeof rawTx === 'object' && rawTx !== null ? (rawTx as TxJson) : {});
  const fieldCheck = verifyChargeTxFields(txBody, {
    amount: config.amount,
    currency,
    destinationTag: config.destinationTag,
    invoiceId: expectedInvoiceId,
    recipient: config.recipient,
    requireLastLedgerSequence: false,
  });

  if (!fieldCheck.ok) {
    return freshChallenge(fieldCheck.problem, fieldCheck.detail, fieldCheck.code);
  }

  if (
    !deliveredMatches(parsedLookup.output.meta?.delivered_amount, {
      amount: config.amount,
      currency,
    })
  ) {
    return freshChallenge(
      'payment-insufficient',
      'The ledger’s delivered_amount does not match the Challenge amount.',
      'PAYMENT_INSUFFICIENT',
    );
  }

  // Claim the Idempotency-Key, the tx hash and the challenge (namespaced by network) so none can be replayed.
  const pendingClaims = [
    ...(config.idempotencyKey ? [`idemp:${config.idempotencyKey}`] : []),
    `tx:${hash}`,
    `challenge:${credential.challenge.id}`,
  ];

  if (!(await claimAll(config.store, config.network, pendingClaims))) {
    return freshChallenge(
      'invalid-challenge',
      'This transaction hash, Challenge or Idempotency-Key has already been used.',
      'REPLAY_DETECTED',
    );
  }

  const receipt: MppReceipt = {
    method: 'xrpl',
    reference: hash,
    status: 'success',
    timestamp: new Date(now()).toISOString(),
    txHash: hash,
  };

  if (parsedLookup.output.ledger_index !== undefined) {
    receipt.ledgerIndex = parsedLookup.output.ledger_index;
  }

  return {
    ok: true,
    payer: fieldCheck.payer,
    receipt,
    receiptHeader: encodeMppReceipt(receipt),
  };
};

export const mppProblemResponse = (outcome: Extract<MppChargeOutcome, { ok: false }>): Response =>
  new Response(JSON.stringify(outcome.problem), {
    headers: {
      'cache-control': 'no-store',
      'content-type': 'application/problem+json',
      [HEADER_WWW_AUTHENTICATE]: outcome.wwwAuthenticate,
    },
    status: 402,
  });
