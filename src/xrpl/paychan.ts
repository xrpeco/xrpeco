import * as v from 'valibot';
import { decodeAccountId } from 'xrp-dev/address';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { concatBytes, ed25519, secp256k1, sha512Half } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { notifyStored, readStoredJson, storedAtom } from '../lib/storage.ts';
import { readObjects } from './account.ts';
import { fromBase64Url, fromHex, toBase64Url, utf8 } from './hex.ts';
import { ED_PREFIX, u32 } from './keys.ts';
import { RIPPLE_EPOCH } from './rippleTime.ts';
import { txHash } from './schemas.ts';
import { classicAddress, hex } from './schemas.ts';

// XRPL Payment Channel keylet namespace ('x' = 0x0078) and claim hash prefix ('CLM\0').
const PAYCHAN_SPACE = new Uint8Array([0x00, 0x78]);
const CLAIM_PREFIX = new Uint8Array([0x43, 0x4c, 0x4d, 0x00]);

/** Default settle delay (3 days) giving the receiver time to claim before a payer-requested close finishes. */
export const DEFAULT_SETTLE_DELAY_SECONDS = 3 * 86_400;

/** For shops that expect a long blackout: claims stay acceptable offline longer, and the payer waits as long to close. */
export const LONG_SETTLE_DELAY_SECONDS = 7 * 86_400;

/**
 * The time an offline receiver keeps to get online and redeem. The payer can close a channel SettleDelay after asking,
 * so a claim on a channel with less, or one ending sooner, could be worthless by the time the receiver submits it.
 */
const REDEEM_MARGIN_SECONDS = 86_400;

/** Default channel lifetime (30 days) after which the payer can reclaim unused XRP. */
export const DEFAULT_CHANNEL_TTL_SECONDS = 30 * 86_400;

const u64 = (value: bigint) => {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setBigUint64(0, value, false);

  return bytes;
};

/** Ledger keylet of a Payment Channel: SHA512Half(0x0078 || src || dst || uint32BE(sequence)). */
export const channelId = (account: string, destination: string, sequence: number): string =>
  bytesToHex(
    sha512Half(
      concatBytes(
        PAYCHAN_SPACE,
        decodeAccountId(account),
        decodeAccountId(destination),
        u32(sequence),
      ),
    ),
  );

/** Bytes signed for an off-ledger Payment Channel claim: `CLM\0` || channelId(32B) || drops(uint64BE). */
const encodeClaimMessage = (id: string, amountDrops: bigint): Uint8Array => {
  if (!v.is(txHash, id)) {
    throw new Error('Channel ID must be 64 hex characters.');
  }

  if (amountDrops <= 0n || amountDrops > 0xff_ff_ff_ff_ff_ff_ff_ffn) {
    throw new Error('Claim amount out of range.');
  }

  return concatBytes(CLAIM_PREFIX, fromHex(id), u64(amountDrops));
};

/** Domain-separated challenge signed by the wallet to derive a dedicated Ed25519 channel key (never the master key). */
export const channelKeyChallenge = (destination: string, nonce: string): Uint8Array =>
  utf8(`xrp.eco/paychan/v1:${destination}:${nonce}`);

type ChannelKey = {
  destroy: () => void;
  privateKey: Uint8Array;
  /** 33-byte Ed25519 public key with `ED` prefix, uppercase hex. */
  publicKey: string;
};

/** Derives a dedicated Ed25519 key for one Payment Channel from a deterministic wallet message signature. */
export const deriveChannelKey = (signatureHex: string): ChannelKey => {
  const privateKey = sha512Half(fromHex(signatureHex));
  const publicKey = bytesToHex(
    concatBytes(Uint8Array.of(ED_PREFIX), ed25519.getPublicKey(privateKey)),
  );

  return {
    destroy: () => {
      privateKey.fill(0);
    },
    privateKey,
    publicKey,
  };
};

/** Signs a cumulative Payment Channel claim with a dedicated Ed25519 channel key. */
export const signChannelClaim = (privateKey: Uint8Array, id: string, amountDrops: bigint): string =>
  bytesToHex(ed25519.sign(encodeClaimMessage(id, amountDrops), privateKey));

/** Verifies an off-ledger Payment Channel claim signature (Ed25519 `ED…` or secp256k1 `02…`/`03…`). */
export const verifyChannelClaim = ({
  amountDrops,
  channelId: id,
  publicKey,
  signature,
}: {
  amountDrops: bigint;
  channelId: string;
  publicKey: string;
  signature: string;
}): boolean => {
  try {
    const pub = fromHex(publicKey);
    const sig = fromHex(signature);
    const msg = encodeClaimMessage(id, amountDrops);

    if (pub.length !== 33) {
      return false;
    }

    if (pub[0] === ED_PREFIX) {
      return sig.length === 64 && ed25519.verify(sig, msg, pub.subarray(1));
    }

    if (pub[0] === 0x02 || pub[0] === 0x03) {
      return secp256k1.verify(sig, sha512Half(msg), pub);
    }

    return false;
  } catch {
    return false;
  }
};

export const paymentChannelCreateTx = ({
  account,
  amountDrops,
  cancelAfterRipple,
  destination,
  publicKey,
  settleDelay = DEFAULT_SETTLE_DELAY_SECONDS,
}: {
  account: string;
  amountDrops: bigint;
  cancelAfterRipple?: number;
  destination: string;
  publicKey: string;
  settleDelay?: number;
}): TxJson => {
  const tx: TxJson = {
    Account: account,
    Amount: String(amountDrops),
    Destination: destination,
    PublicKey: publicKey.toUpperCase(),
    SettleDelay: settleDelay,
    TransactionType: 'PaymentChannelCreate',
  };

  if (cancelAfterRipple !== undefined) {
    tx.CancelAfter = cancelAfterRipple;
  }

  return tx;
};

export const paymentChannelClaimTx = ({
  account,
  amountDrops,
  balanceDrops = amountDrops,
  channelId: id,
  publicKey,
  signature,
}: {
  account: string;
  amountDrops: bigint;
  balanceDrops?: bigint;
  channelId: string;
  publicKey: string;
  signature: string;
}): TxJson => ({
  Account: account,
  Amount: String(amountDrops),
  Balance: String(balanceDrops),
  Channel: id.toUpperCase(),
  PublicKey: publicKey.toUpperCase(),
  Signature: signature.toUpperCase(),
  TransactionType: 'PaymentChannelClaim',
});

// XRPL PaymentChannelClaim tfClose (0x00020000): schedules close after SettleDelay (source) or closes immediately (expired/empty/destination).
export const TF_PAYCHAN_CLOSE = 0x00_02_00_00;

/**
 * Closes a Payment Channel with tfClose. From the payer it only sets the close time (SettleDelay); an expired channel
 * stays on the ledger until a PaymentChannelClaim like this one touches it again, and only then does the unused XRP
 * and the reserve come back (xrpl.org PayChannel).
 */
export const paymentChannelCloseTx = ({
  account,
  channelId: id,
}: {
  account: string;
  channelId: string;
}): TxJson => ({
  Account: account,
  Channel: id.toUpperCase(),
  Flags: TF_PAYCHAN_CLOSE,
  TransactionType: 'PaymentChannelClaim',
});

const CLAIM_QR_PREFIX = 'eco:claim:';

type ClaimQr = {
  amountDrops: bigint;
  channelId: string;
  signature: string;
};

/** Compact QR payload (~214 bytes) for an off-ledger Payment Channel claim. */
export const encodeClaimQr = ({ amountDrops, channelId: id, signature }: ClaimQr): string =>
  `${CLAIM_QR_PREFIX}${id.toUpperCase()}:${amountDrops}:${signature.toUpperCase()}`;

export const isClaimQr = (raw: string): boolean => raw.trim().startsWith(CLAIM_QR_PREFIX);

export const parseClaimQr = (raw: string): ClaimQr | null => {
  const trimmed = raw.trim();

  if (!trimmed.startsWith(CLAIM_QR_PREFIX)) {
    return null;
  }

  const parts = trimmed.slice(CLAIM_QR_PREFIX.length).split(':');

  if (parts.length !== 3) {
    return null;
  }

  const [id, dropsText, sig] = parts;

  if (
    !id ||
    !dropsText ||
    !sig ||
    !v.is(txHash, id) ||
    !/^[1-9]\d*$/.test(dropsText) ||
    !/^[0-9A-F]{128,150}$/i.test(sig)
  ) {
    return null;
  }

  return {
    amountDrops: BigInt(dropsText),
    channelId: id.toUpperCase(),
    signature: sig.toUpperCase(),
  };
};

const ledgerChannel = v.object({
  Account: classicAddress,
  Amount: v.pipe(v.string(), v.regex(/^\d+$/)),
  Balance: v.pipe(v.string(), v.regex(/^\d+$/)),
  CancelAfter: v.optional(v.number()),
  Destination: classicAddress,
  Expiration: v.optional(v.number()),
  PublicKey: hex(66, 66),
  SettleDelay: v.number(),
  index: hex(64, 64),
});

const cachedChannelSchema = v.object({
  account: classicAddress,
  amount: v.pipe(v.string(), v.regex(/^\d+$/)),
  balance: v.pipe(v.string(), v.regex(/^\d+$/)),
  /** Unix seconds of the ledger read. Caches written before this field have none and count as stale. */
  cachedAt: v.optional(v.number()),
  /** Ripple epoch seconds (CancelAfter from the ledger). */
  cancelAfter: v.optional(v.number()),
  channelId: hex(64, 64),
  destination: classicAddress,
  /** Ripple epoch seconds (Expiration from the ledger). */
  expiration: v.optional(v.number()),
  publicKey: hex(66, 66),
  settleDelay: v.number(),
});

export type CachedChannel = v.InferOutput<typeof cachedChannelSchema>;

const savedClaimSchema = v.object({
  account: classicAddress,
  amountDrops: v.pipe(v.string(), v.regex(/^\d+$/)),
  channelId: hex(64, 64),
  deltaDrops: v.pipe(v.string(), v.regex(/^\d+$/)),
  publicKey: hex(66, 66),
  receivedAt: v.number(),
  signature: hex(128, 150),
});

type SavedClaim = v.InferOutput<typeof savedClaimSchema>;

const CHANNEL_NONCE_KEY = 'eco:paychan-nonces';
const CHANNELS_KEY = 'eco:paychan';
const CLAIMS_KEY = 'eco:paychan-claims';
const SENT_KEY = 'eco:paychan-sent';
const LAST_CLAIM_KEY = 'eco:paychan-last-claim';

const channelList = v.array(cachedChannelSchema);
const claimList = v.array(savedClaimSchema);
const stringMap = v.record(v.string(), v.string());

export const channelsAtom = storedAtom<Array<CachedChannel>>(CHANNELS_KEY, channelList, []);
export const claimsAtom = storedAtom<Array<SavedClaim>>(CLAIMS_KEY, claimList, []);
export const sentClaimsAtom = storedAtom<Record<string, string>>(SENT_KEY, stringMap, {});

const lastClaimMap = v.record(v.string(), v.object({ deltaDrops: v.string(), qr: v.string() }));

/** The last claim QR signed per channel, so a claim the shop did not scan is shown again instead of signed over. */
export const lastClaimsAtom = storedAtom<v.InferOutput<typeof lastClaimMap>>(
  LAST_CLAIM_KEY,
  lastClaimMap,
  {},
);

const writeJson = <T>(key: string, value: T) => {
  localStorage.setItem(key, JSON.stringify(value));
  notifyStored(key);
};

export const saveChannelNonce = (publicKey: string, nonce: string) => {
  const map = readStoredJson(CHANNEL_NONCE_KEY, stringMap, {});
  writeJson(CHANNEL_NONCE_KEY, { ...map, [publicKey.toUpperCase()]: nonce });
};

export const readChannelNonce = (publicKey: string): string | null =>
  readStoredJson(CHANNEL_NONCE_KEY, stringMap, {})[publicKey.toUpperCase()] ?? null;

const CHANNEL_BACKUP_PREFIX = 'eco:paychan-backup:';

const channelBackup = v.object({ nonces: stringMap, sent: stringMap });

/**
 * The nonces that re-derive each channel key and the running totals already signed, as one line to write down. The
 * paper backup restores the wallet but not these: without the nonce a new device cannot sign for the channel, and
 * without the total its next claim would not be higher than one the shop already holds. Neither moves money alone:
 * every key derivation needs the wallet's own signature.
 */
export const exportChannelBackup = (): string | null => {
  const nonces = readStoredJson(CHANNEL_NONCE_KEY, stringMap, {});

  return Object.keys(nonces).length === 0
    ? null
    : `${CHANNEL_BACKUP_PREFIX}${toBase64Url(
        utf8(JSON.stringify({ nonces, sent: readStoredJson(SENT_KEY, stringMap, {}) })),
      )}`;
};

/** Merges a channel backup into this device; a running total only ever goes up. */
export const restoreChannelBackup = (text: string): boolean => {
  const trimmed = text.trim();

  if (!trimmed.startsWith(CHANNEL_BACKUP_PREFIX)) {
    return false;
  }

  let parsed: v.InferOutput<typeof channelBackup>;

  try {
    parsed = v.parse(
      channelBackup,
      JSON.parse(
        new TextDecoder().decode(fromBase64Url(trimmed.slice(CHANNEL_BACKUP_PREFIX.length))),
      ),
    );
  } catch {
    return false;
  }

  writeJson(CHANNEL_NONCE_KEY, {
    ...readStoredJson(CHANNEL_NONCE_KEY, stringMap, {}),
    ...parsed.nonces,
  });

  for (const [id, total] of Object.entries(parsed.sent)) {
    const here = readStoredJson(SENT_KEY, stringMap, {})[id.toUpperCase()];

    if (/^\d+$/.test(total) && (!here || !/^\d+$/.test(here) || BigInt(total) > BigInt(here))) {
      recordSentClaimDrops(id, BigInt(total));
    }
  }

  return true;
};

export const recordSentClaimDrops = (
  id: string,
  totalDrops: bigint,
  last?: { deltaDrops: bigint; qr: string },
) => {
  const map = readStoredJson(SENT_KEY, stringMap, {});
  writeJson(SENT_KEY, { ...map, [id.toUpperCase()]: String(totalDrops) });

  if (last) {
    const claims = readStoredJson(LAST_CLAIM_KEY, lastClaimMap, {});
    writeJson(LAST_CLAIM_KEY, {
      ...claims,
      [id.toUpperCase()]: { deltaDrops: String(last.deltaDrops), qr: last.qr },
    });
  }
};

const saveCachedChannels = (channels: ReadonlyArray<CachedChannel>) =>
  writeJson(CHANNELS_KEY, channels);

const readSavedClaims = (): Array<SavedClaim> => readStoredJson(CLAIMS_KEY, claimList, []);

export const upsertSavedClaim = (claim: SavedClaim) => {
  const rest = readSavedClaims().filter((item) => item.channelId !== claim.channelId);
  writeJson(CLAIMS_KEY, [...rest, claim]);
};

export const removeSavedClaim = (id: string) => {
  writeJson(
    CLAIMS_KEY,
    readSavedClaims().filter((item) => item.channelId !== id.toUpperCase()),
  );
};

/** Reads every Payment Channel where `account` is either payer or receiver, and caches them for offline use. */
export const readChannels = async (
  client: RpcClient,
  account: string,
): Promise<Array<CachedChannel>> => {
  const raw = await readObjects(client, account, 'payment_channel');

  const channels: Array<CachedChannel> = raw.flatMap((item) => {
    const parsed = v.safeParse(ledgerChannel, item);

    if (!parsed.success) {
      return [];
    }

    const row = parsed.output;

    const entry: CachedChannel = {
      account: row.Account,
      amount: row.Amount,
      balance: row.Balance,
      cachedAt: Math.floor(Date.now() / 1000),
      channelId: row.index.toUpperCase(),
      destination: row.Destination,
      publicKey: row.PublicKey.toUpperCase(),
      settleDelay: row.SettleDelay,
    };

    if (row.CancelAfter !== undefined) {
      entry.cancelAfter = row.CancelAfter;
    }

    if (row.Expiration !== undefined) {
      entry.expiration = row.Expiration;
    }

    return [entry];
  });

  saveCachedChannels(channels);

  return channels;
};

export type ClaimCheckError =
  | 'unreadable'
  | 'unknown_channel'
  | 'not_for_me'
  | 'expired'
  | 'short_settle'
  | 'stale_cache'
  | 'over_channel'
  | 'not_higher'
  | 'bad_signature';

export type ClaimCheck =
  | {
      account: string;
      amountDrops: bigint;
      channelId: string;
      deltaDrops: bigint;
      ok: true;
      publicKey: string;
      signature: string;
    }
  | { ok: false; reason: ClaimCheckError };

/** Offline verification of a scanned Payment Channel claim against the receiver's cached channels. */
export const checkChannelClaim = (
  raw: string,
  {
    channels,
    me,
    nowUnix = Math.floor(Date.now() / 1000),
    saved,
  }: {
    channels: ReadonlyArray<CachedChannel>;
    me: string;
    nowUnix?: number;
    saved: ReadonlyArray<SavedClaim>;
  },
): ClaimCheck => {
  const qr = parseClaimQr(raw);

  if (!qr) {
    return { ok: false, reason: 'unreadable' };
  }

  const channel = channels.find((item) => item.channelId === qr.channelId);

  if (!channel) {
    return { ok: false, reason: 'unknown_channel' };
  }

  if (channel.destination !== me) {
    return { ok: false, reason: 'not_for_me' };
  }

  if (channel.settleDelay < REDEEM_MARGIN_SECONDS) {
    return { ok: false, reason: 'short_settle' };
  }

  // A close the payer asked for after this read set an Expiration the cache does not show, at least SettleDelay after
  // the read. Past SettleDelay minus the redeem day, the claim may no longer be payable by the time we are online.
  if (
    channel.cachedAt === undefined ||
    nowUnix - channel.cachedAt > channel.settleDelay - REDEEM_MARGIN_SECONDS
  ) {
    return { ok: false, reason: 'stale_cache' };
  }

  const nowRipple = nowUnix - RIPPLE_EPOCH;

  if (
    (channel.cancelAfter !== undefined &&
      nowRipple >= channel.cancelAfter - REDEEM_MARGIN_SECONDS) ||
    (channel.expiration !== undefined && nowRipple >= channel.expiration - REDEEM_MARGIN_SECONDS)
  ) {
    return { ok: false, reason: 'expired' };
  }

  if (qr.amountDrops > BigInt(channel.amount)) {
    return { ok: false, reason: 'over_channel' };
  }

  const previous = saved.find((item) => item.channelId === qr.channelId);
  const floor = BigInt(channel.balance);
  const prevDrops = previous ? BigInt(previous.amountDrops) : 0n;
  const highest = prevDrops > floor ? prevDrops : floor;

  if (qr.amountDrops <= highest) {
    return { ok: false, reason: 'not_higher' };
  }

  const valid = verifyChannelClaim({
    amountDrops: qr.amountDrops,
    channelId: qr.channelId,
    publicKey: channel.publicKey,
    signature: qr.signature,
  });

  if (!valid) {
    return { ok: false, reason: 'bad_signature' };
  }

  return {
    account: channel.account,
    amountDrops: qr.amountDrops,
    channelId: qr.channelId,
    deltaDrops: qr.amountDrops - highest,
    ok: true,
    publicKey: channel.publicKey,
    signature: qr.signature,
  };
};
