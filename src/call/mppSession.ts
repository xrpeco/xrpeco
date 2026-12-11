import * as v from 'valibot';
import { autofill, type RpcClient, submitAndWait } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { fromBase64Url } from '../xrpl/hex.ts';
import { verifyChannelClaim } from '../xrpl/paychan.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';
import { classicAddress, txHash } from '../xrpl/schemas.ts';
import {
  createMppChallenge,
  encodeMppReceipt,
  formatWwwAuthenticate,
  makeMppProblem,
  type MppChallenge,
  MPP_NETWORKS,
  type MppNetwork,
  type MppProblem,
  type MppProblemCode,
  type MppReceipt,
  type MppSessionRequest,
  parseMppAuthorization,
  verifyMppChallengeBinding,
  type XrplMppErrorCode,
} from './mpp.ts';
import type { MppStore } from './paymentStore.ts';

const DEFAULT_MIN_SETTLE_DELAY_SECONDS = 3600;
const DEFAULT_SETTLEMENT_MARGIN_MS = 5 * 60 * 1000;
const TF_CLOSE = 0x00_02_00_00;

export type LedgerPayChannel = {
  Account: string;
  Amount: string;
  Balance: string;
  CancelAfter?: number;
  Destination: string;
  Expiration?: number;
  PublicKey: string;
  SettleDelay: number;
};

const ledgerChannelSchema = v.object({
  Account: classicAddress,
  Amount: v.pipe(v.string(), v.regex(/^\d+$/)),
  Balance: v.pipe(v.string(), v.regex(/^\d+$/)),
  CancelAfter: v.optional(v.number()),
  Destination: classicAddress,
  Expiration: v.optional(v.number()),
  PublicKey: v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]{66}$/)),
  SettleDelay: v.number(),
});

const ledgerEntryResponseSchema = v.object({
  node: v.optional(ledgerChannelSchema),
});

export type ChannelLookup = (channelId: string) => Promise<LedgerPayChannel | null>;

/** Reads a validated PayChannel ledger object via `ledger_entry` (`xrp-dev/client`). */
export const defaultChannelLookup =
  (client: RpcClient): ChannelLookup =>
  async (channelId) => {
    try {
      const response = await client.request('ledger_entry', {
        ledger_index: 'validated',
        payment_channel: channelId.toUpperCase(),
      });
      const parsed = v.safeParse(ledgerEntryResponseSchema, response);

      return parsed.success && parsed.output.node ? parsed.output.node : null;
    } catch {
      return null;
    }
  };

const sessionRequestSchema = v.object({
  amount: v.pipe(v.string(), v.regex(/^[1-9]\d*$/)),
  currency: v.literal('XRP'),
  description: v.optional(v.string()),
  methodDetails: v.object({
    channelId: v.optional(txHash),
    minSettleDelay: v.optional(v.number()),
    network: v.picklist(MPP_NETWORKS),
  }),
  recipient: classicAddress,
});

const decodeSessionRequest = (encoded: string): MppSessionRequest | null => {
  try {
    const parsed = v.safeParse(
      sessionRequestSchema,
      JSON.parse(new TextDecoder().decode(fromBase64Url(encoded))),
    );

    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
};
export type VoucherAcceptedInfo = {
  channelId: string;
  closesAt?: Date;
  cumulative: bigint;
  remainingDrops: bigint;
};

export type MppSessionConfig = {
  channelLookup?: ChannelLookup;
  client?: RpcClient;
  description?: string;
  incrementDrops: bigint;
  minSettleDelay?: number;
  network: MppNetwork;
  now?: () => number;
  onDisputeDetected?: (info: { balance: bigint; cancelAfter: Date; channelId: string }) => void;
  onVoucherAccepted?: (info: VoucherAcceptedInfo) => void;
  realm: string;
  recipient: string;
  secret: string;
  settlementMarginMs?: number;
  store: MppStore;
};

export type MppSessionOutcome =
  | {
      channelId: string;
      cumulative: bigint;
      ok: true;
      payer: string;
      receipt: MppReceipt;
      receiptHeader: string;
    }
  | { challenge: MppChallenge; ok: false; problem: MppProblem; wwwAuthenticate: string };

const rippleTimeToMs = (rippleSeconds: number) => (rippleSeconds + RIPPLE_EPOCH) * 1000;

/**
 * Keyless verifier for MPP `xrpl` `session` (Payment Channel cumulative voucher) credentials.
 * Validates the channel state, signature (`verifyChannelClaim`), settlement margin, and advances the atomic high-water mark.
 * Does NOT hold or require any recipient signing key.
 */
export const verifyMppSession = async (
  authorizationHeader: string | null,
  config: MppSessionConfig,
): Promise<MppSessionOutcome> => {
  const now = config.now ?? (() => Date.now());
  const minSettleDelay = config.minSettleDelay ?? DEFAULT_MIN_SETTLE_DELAY_SECONDS;
  const settlementMarginMs = config.settlementMarginMs ?? DEFAULT_SETTLEMENT_MARGIN_MS;
  const lookup =
    config.channelLookup ?? (config.client ? defaultChannelLookup(config.client) : null);

  if (!lookup) {
    throw new Error('verifyMppSession requires either `channelLookup` or `client`.');
  }

  const freshChallenge = async (
    problem: MppProblemCode,
    detail: string,
    code?: XrplMppErrorCode,
  ): Promise<MppSessionOutcome> => {
    const request: MppSessionRequest = {
      amount: String(config.incrementDrops),
      currency: 'XRP',
      methodDetails: {
        minSettleDelay,
        network: config.network,
      },
      recipient: config.recipient,
    };

    if (config.description !== undefined) {
      request.description = config.description;
    }

    const challenge = await createMppChallenge({
      description: config.description,
      intent: 'session',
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
    return freshChallenge('payment-required', 'Payment Channel session voucher is required.');
  }

  const credential = parseMppAuthorization(authorizationHeader);

  if (!credential || credential.challenge.intent !== 'session') {
    return freshChallenge(
      'malformed-credential',
      'Authorization header is not a valid XRPL session Payment credential.',
    );
  }

  if (credential.payload.type !== 'voucher') {
    return freshChallenge('malformed-credential', 'Session intent requires a voucher payload.');
  }

  const validBinding = await verifyMppChallengeBinding(credential.challenge, config.secret);

  if (!validBinding || credential.challenge.realm !== config.realm) {
    return freshChallenge('invalid-challenge', 'Challenge signature or realm is invalid.');
  }

  const expiresMs = Date.parse(credential.challenge.expires);

  if (!Number.isFinite(expiresMs) || expiresMs <= now()) {
    return freshChallenge('payment-expired', 'Payment Challenge has expired.');
  }

  const decodedReq = decodeSessionRequest(credential.challenge.request);

  if (!decodedReq) {
    return freshChallenge('invalid-challenge', 'Session Challenge request is unreadable.');
  }

  if (decodedReq.methodDetails.network !== config.network) {
    return freshChallenge(
      'invalid-challenge',
      `Challenge network (${decodedReq.methodDetails.network}) does not match server network (${config.network}).`,
      'NETWORK_MISMATCH',
    );
  }

  if (
    decodedReq.recipient !== config.recipient ||
    BigInt(decodedReq.amount) !== config.incrementDrops
  ) {
    return freshChallenge(
      'invalid-challenge',
      'Challenge parameters do not match this route configuration.',
    );
  }

  const channelId = credential.payload.channelId.toUpperCase();
  const cumulative = BigInt(credential.payload.cumulative);

  const channel = await lookup(channelId);

  if (!channel) {
    return freshChallenge(
      'verification-failed',
      `Payment channel ${channelId} was not found on the ledger.`,
      'CHANNEL_NOT_FOUND',
    );
  }

  if (channel.Destination !== config.recipient) {
    return freshChallenge(
      'verification-failed',
      'Payment channel Destination does not match the server recipient.',
      'DESTINATION_PERMISSION_DENIED',
    );
  }

  if (channel.SettleDelay < minSettleDelay) {
    return freshChallenge(
      'verification-failed',
      `Channel SettleDelay (${channel.SettleDelay}s) is below minimum (${minSettleDelay}s).`,
      'CHANNEL_SETTLE_DELAY_TOO_SHORT',
    );
  }

  const currentMs = now();
  const expirationMs =
    channel.Expiration !== undefined ? rippleTimeToMs(channel.Expiration) : undefined;
  const cancelAfterMs =
    channel.CancelAfter !== undefined ? rippleTimeToMs(channel.CancelAfter) : undefined;

  if (
    (expirationMs !== undefined && expirationMs <= currentMs) ||
    (cancelAfterMs !== undefined && cancelAfterMs <= currentMs)
  ) {
    return freshChallenge(
      'payment-expired',
      'Payment channel has already expired.',
      'CHANNEL_EXPIRED',
    );
  }

  if (
    (expirationMs !== undefined && expirationMs <= currentMs + settlementMarginMs) ||
    (cancelAfterMs !== undefined && cancelAfterMs <= currentMs + settlementMarginMs)
  ) {
    return freshChallenge(
      'verification-failed',
      'Payment channel is inside its settlement closing margin.',
      'CHANNEL_CLOSING',
    );
  }

  const capacity = BigInt(channel.Amount);

  if (cumulative > capacity) {
    return freshChallenge(
      'payment-insufficient',
      'Voucher cumulative total exceeds channel deposit capacity.',
      'CHANNEL_EXHAUSTED',
    );
  }

  const signatureOk = verifyChannelClaim({
    amountDrops: cumulative,
    channelId,
    publicKey: channel.PublicKey,
    signature: credential.payload.signature,
  });

  if (!signatureOk) {
    return freshChallenge(
      'verification-failed',
      'Voucher signature failed verification against the channel public key.',
      'INVALID_SIGNATURE',
    );
  }

  const advanced = await config.store.advanceChannelMark({
    channelId,
    cumulativeDrops: cumulative,
    minIncrementDrops: config.incrementDrops,
    network: config.network,
  });

  if (!advanced.ok) {
    if (advanced.reason === 'finalized') {
      return freshChallenge(
        'payment-expired',
        'Payment channel has already been finalized.',
        'CHANNEL_EXPIRED',
      );
    }
    if (advanced.reason === 'replay') {
      return freshChallenge(
        'invalid-challenge',
        'Voucher cumulative amount does not exceed the recorded high-water mark.',
        'REPLAY_DETECTED',
      );
    }

    return freshChallenge(
      'payment-insufficient',
      'Voucher increment is smaller than the required request amount.',
    );
  }

  const closesAtMs =
    expirationMs !== undefined && cancelAfterMs !== undefined
      ? Math.min(expirationMs, cancelAfterMs)
      : (expirationMs ?? cancelAfterMs);

  const acceptedInfo: VoucherAcceptedInfo = {
    channelId,
    cumulative,
    remainingDrops: capacity - cumulative,
  };

  if (closesAtMs !== undefined) {
    acceptedInfo.closesAt = new Date(closesAtMs);
  }

  config.onVoucherAccepted?.(acceptedInfo);

  if (cancelAfterMs !== undefined) {
    config.onDisputeDetected?.({
      balance: BigInt(channel.Balance),
      cancelAfter: new Date(cancelAfterMs),
      channelId,
    });
  }

  // Per https://mpp.dev/payment-methods/xrpl#receipt, a voucher receipt carries channelId + cumulative and no txHash.
  const receipt: MppReceipt = {
    channelId,
    cumulative: String(cumulative),
    method: 'xrpl',
    reference: channelId,
    status: 'success',
    timestamp: new Date(currentMs).toISOString(),
  };

  return {
    channelId,
    cumulative,
    ok: true,
    payer: channel.Account,
    receipt,
    receiptHeader: encodeMppReceipt(receipt),
  };
};

/**
 * Separate collector helper (holds the recipient signing capability, isolated from keyless request verification).
 * Submits `PaymentChannelClaim` with `tfClose` for the highest stored cumulative mark and finalizes the channel in the store.
 */
export const closeMppChannel = async ({
  channelId,
  client,
  network,
  publicKey,
  recipient,
  sign,
  signature,
  store,
}: {
  channelId: string;
  client: RpcClient;
  network: MppNetwork;
  publicKey: string;
  recipient: string;
  sign: (
    tx: TxJson,
  ) => Promise<{ hash: string; tx_blob: string }> | { hash: string; tx_blob: string };
  signature: string;
  store: MppStore;
}): Promise<{ cumulative: bigint; hash: string } | { alreadyFinalized: true }> => {
  const id = channelId.toUpperCase();
  const mark = await store.readChannelMark(network, id);

  if (!mark || mark.finalized || mark.cumulativeDrops <= 0n) {
    return { alreadyFinalized: true };
  }

  const unsigned: TxJson = {
    Account: recipient,
    Amount: String(mark.cumulativeDrops),
    Balance: String(mark.cumulativeDrops),
    Channel: id,
    Flags: TF_CLOSE,
    PublicKey: publicKey.toUpperCase(),
    Signature: signature.toUpperCase(),
    TransactionType: 'PaymentChannelClaim',
  };

  const filled = await autofill(client, unsigned);
  const signed = await sign(filled);
  const settled = await submitAndWait(client, signed.tx_blob);

  if (settled.transaction_result !== 'tesSUCCESS') {
    throw new Error(`PaymentChannelClaim close failed with ${settled.transaction_result}.`);
  }

  await store.finalizeChannel(network, id);

  return { cumulative: mark.cumulativeDrops, hash: settled.hash };
};
