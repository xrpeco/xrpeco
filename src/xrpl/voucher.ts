import * as v from 'valibot';
import { decodeAccountId, encodeAccountId } from 'xrp-dev/address';
import type { RpcClient } from 'xrp-dev/client';
import {
  decode,
  encode,
  hashTransaction,
  signerMatchesAccount,
  type TxJson,
  verifyTransaction,
} from 'xrp-dev/codec';
import { bytesToHex } from 'xrp-dev/crypto';
import { isEntryMissing, readAccount, readObjects, spendable } from './account.ts';
import { BATCH_MODE, INNER_BATCH_TXN, type InnerResult, submitSignedBatch } from './batch.ts';
import { CREDENTIALS, type Credential, readCredential } from './credential.ts';
import { isTxNotFound } from './failover.ts';
import { fromHex, hexUtf8, utf8FromHex } from './hex.ts';
import type { BatchSignerEntry } from './keys.ts';
import { type AccountTxEntry, MAX_PAGES, readAccountTx } from './ledger.ts';
import { memo, readMemo, XRPECO_SOURCE_TAG } from './meaning.ts';
import { formatXrp, parseXrp } from './network.ts';
import { rippleTime } from './rippleTime.ts';

// tfMPTCanLock | tfMPTRequireAuth | tfMPTCanTransfer | tfMPTCanClawback (XLS-33): only holders the issuer allowed can
// hold or receive the voucher, holders can pay shops, and the issuer can lock and take back expired or misused ones.
// Issuances made before RequireAuth (0x62) keep their flags: MPT flags cannot change after issuance.
const VOUCHER_FLAGS = 0x02 | 0x04 | 0x20 | 0x40;
const TF_MPT_UNAUTHORIZE = 0x01;
// MPTokenIssuanceSet without a Holder: lock the whole issuance (lsfMPTLocked on the MPTokenIssuance).
const TF_MPT_LOCK = 0x01;
const MPT_METADATA_MAX_BYTES = 1024;
// Ledger flags (XLS-33): lsfMPTLocked is 0x01 on both the MPTokenIssuance and a holder's MPToken. On the
// issuance, lsfMPTRequireAuth; on the MPToken, lsfMPTAuthorized (the issuer's allowance).
const LSF_MPT_REQUIRE_AUTH = 0x04;
const LSF_MPT_LOCKED = 0x01;
const LSF_MPT_AUTHORIZED = 0x02;

// The issuer pays a shop back for a returned voucher with a payout memo that names the voucher's transaction hash.
const redeemPayout = v.object({ voucher: v.string() });

export const redeemMemo = (voucherHash: string) =>
  memo('payout', { voucher: voucherHash.toUpperCase() });

// Payments made before the payout memo carried the raw hash under this type; they still count as paid.
const LEGACY_REDEEM_MEMO = hexUtf8('xrp.eco/redeem');

// An MPT issuance id is the issuing transaction's Sequence (4 bytes, big-endian) followed by the issuer's account id.
export const issuanceId = (sequence: number, issuer: string) => {
  const bytes = new Uint8Array(24);
  new DataView(bytes.buffer).setUint32(0, sequence);
  bytes.set(decodeAccountId(issuer), 4);

  return bytesToHex(bytes);
};

export const voucherIssuer = (id: string) => encodeAccountId(fromHex(id).slice(4));

/** `host/path` without a scheme, the form XLS-89 and XLS-70 use for URIs (HTTPS assumed). */
export const campaignLink = (host: string, campaignId: string) => `${host}/c/${campaignId}`;

/** Standalone voucher program link on a dedicated issuer account, decoupled from donation box accounts. */
export const voucherProgramLink = (host: string, issuer: string) =>
  `${host}/vouchers?issuer=${issuer}`;

/**
 * XLS-89 compact keys keep the metadata under the ledger's 1024-byte cap while explorers and wallets can still show
 * the voucher's name and where it comes from. The expiry sits in `ai` (additional info) as Ripple epoch seconds, like
 * a Credential's Expiration: the ledger does not enforce it, but anyone can read the terms the organizer committed to
 * before handing anything out.
 */
export const voucherMetadataHex = ({
  box,
  description,
  expiresAtRipple,
  faceDrops,
  link,
  linkLabel,
  title,
}: {
  /** The donation box this voucher is for; the box's own funding payment must name the issuer as well (E). */
  box?: string;
  description: string;
  expiresAtRipple?: number;
  /** What one voucher is worth to a shop, in XRP drops. */
  faceDrops?: bigint;
  link: string;
  linkLabel: string;
  title: string;
}) => {
  const terms = {
    box,
    expires: expiresAtRipple,
    face: faceDrops === undefined ? undefined : { currency: 'XRP', value: formatXrp(faceDrops) },
  };

  const hex = hexUtf8(
    JSON.stringify({
      ac: 'other',
      // JSON.stringify leaves out `ai` when it has no terms, and any term that is undefined.
      ai: Object.values(terms).some((term) => term !== undefined) ? terms : undefined,
      d: description,
      i: `${link.split('/')[0]}/icon.svg`,
      in: title,
      n: `${title} 商品券`,
      t: 'ECO',
      us: [{ c: 'website', t: linkLabel, u: link }],
    }),
  );

  if (hex.length / 2 > MPT_METADATA_MAX_BYTES) {
    throw new Error('The voucher metadata is over 1024 bytes.');
  }

  return hex;
};

/** XLS-89 metadata for a standalone MPT voucher program issued from its own dedicated XRPL account. */
export const voucherProgramMetadata = ({
  box,
  expiresAtRipple,
  faceDrops,
  link,
  title,
}: {
  box?: string;
  expiresAtRipple: number;
  faceDrops: bigint;
  link: string;
  title: string;
}) =>
  voucherMetadataHex({
    box,
    description: 'Disaster relief voucher issued by a dedicated voucher program account.',
    expiresAtRipple,
    faceDrops,
    link,
    linkLabel: 'Voucher program',
    title,
  });

/**
 * MaximumAmount is the planned count, so the ledger refuses to hand out more than was planned (B). The issuer must
 * already hold count × face in XRP: the ledger cannot compare the two, so this is checked before signing.
 */
export const issueVoucherTx = ({
  count,
  fundingDrops,
  issuer,
  metadata,
}: {
  count: bigint;
  /** XRP the issuer can spend now, in drops. */
  fundingDrops: bigint;
  issuer: string;
  metadata: string;
}): TxJson => {
  const { faceDrops } = voucherTerms(metadata);

  if (count <= 0n) {
    throw new Error('Voucher count must be positive.');
  }

  if (faceDrops === null) {
    throw new Error('The voucher metadata has no face value.');
  }

  if (fundingDrops < count * faceDrops) {
    throw new Error('The issuer holds less XRP than count × face value.');
  }

  return {
    Account: issuer,
    AssetScale: 0,
    Flags: VOUCHER_FLAGS,
    MaximumAmount: String(count),
    MPTokenMetadata: metadata,
    TransactionType: 'MPTokenIssuanceCreate',
  };
};

export const authorizeVoucherTx = (holder: string, id: string): TxJson => ({
  Account: holder,
  MPTokenIssuanceID: id,
  TransactionType: 'MPTokenAuthorize',
});

const VOUCHED_TYPES = [CREDENTIALS.UKETORI, CREDENTIALS.SHOP].map((type) => type.toUpperCase());

type Vouch = Pick<Credential, 'CredentialType' | 'Issuer' | 'Subject' | 'accepted' | 'expired'>;

/** Whether the issuer may allow this holder: it holds the issuer's accepted, unexpired ECO_UKETORI or ECO_SHOP. */
export const isVouched = (credentials: ReadonlyArray<Vouch>, issuer: string, holder: string) =>
  credentials.some(
    (credential) =>
      credential.Issuer === issuer &&
      credential.Subject === holder &&
      credential.accepted &&
      !credential.expired &&
      VOUCHED_TYPES.includes(credential.CredentialType.toUpperCase()),
  );

/** The issuer's ECO_UKETORI and ECO_SHOP for `holder` that are on the ledger, for `isVouched`. */
export const readHolderVouches = async (client: RpcClient, issuer: string, holder: string) =>
  (
    await Promise.all(
      (['UKETORI', 'SHOP'] as const).map((kind) =>
        readCredential(client, { issuer, kind, subject: holder }),
      ),
    )
  ).filter((credential) => credential !== null);

/**
 * Whether `holder` can ever be allowed to hold this voucher. Without RequireAuth anyone can; with it only an account the
 * issuer vouches for (`isVouched`), so anyone else would lock the owner reserve and wait for an allowance that never comes.
 */
export const readCanHold = async (client: RpcClient, id: string, holder: string) => {
  const issuer = voucherIssuer(id);
  const [{ requireAuth }, vouches] = await Promise.all([
    readVoucherTerms(client, id),
    readHolderVouches(client, issuer, holder),
  ]);

  return !requireAuth || isVouched(vouches, issuer, holder);
};

/**
 * The issuer's half of the two-step allowance under tfMPTRequireAuth (A): after the holder's own MPTokenAuthorize,
 * the issuer sends one naming the Holder. Only a recipient or shop this issuer vouched for is allowed.
 */
export const allowHolderTx = ({
  credentials,
  holder,
  id,
  issuer,
}: {
  credentials: ReadonlyArray<Vouch>;
  holder: string;
  id: string;
  issuer: string;
}): TxJson => {
  if (!isVouched(credentials, issuer, holder)) {
    throw new Error(
      'Only an account holding this issuer’s accepted ECO_UKETORI or ECO_SHOP can hold its vouchers.',
    );
  }

  return {
    Account: issuer,
    Holder: holder,
    MPTokenIssuanceID: id,
    TransactionType: 'MPTokenAuthorize',
  };
};

/**
 * Withdraws the issuer's allowance. It lands while the holder still has a balance; the holder can then neither send,
 * not even back to the issuer, nor receive, and Clawback still takes the balance (proved on testnet, docs/tx/tokens.md).
 */
export const withdrawHolderTx = ({
  holder,
  id,
  issuer,
}: {
  holder: string;
  id: string;
  issuer: string;
}): TxJson => ({
  Account: issuer,
  Flags: TF_MPT_UNAUTHORIZE,
  Holder: holder,
  MPTokenIssuanceID: id,
  TransactionType: 'MPTokenAuthorize',
});

/** Deletes a zero-balance MPToken object so the holder reclaims the 0.2 XRP owner reserve (XLS-33). */
export const unauthorizeVoucherTx = (holder: string, id: string): TxJson => ({
  Account: holder,
  Flags: TF_MPT_UNAUTHORIZE,
  MPTokenIssuanceID: id,
  TransactionType: 'MPTokenAuthorize',
});

export const sendVoucherTx = ({
  count,
  from,
  id,
  to,
}: {
  count: bigint;
  from: string;
  id: string;
  to: string;
}): TxJson => {
  if (count <= 0n) {
    throw new Error('Voucher count must be positive.');
  }

  return {
    Account: from,
    Amount: { mpt_issuance_id: id, value: String(count) },
    Destination: to,
    TransactionType: 'Payment',
  };
};

/** Issuer clawback of misused vouchers (requires tfMPTCanClawback on issuance, XLS-33). */
export const clawbackVoucherTx = ({
  count,
  holder,
  id,
  issuer,
}: {
  count: bigint;
  holder: string;
  id: string;
  issuer: string;
}): TxJson => {
  if (count <= 0n) {
    throw new Error('Clawback count must be positive.');
  }

  return {
    Account: issuer,
    Amount: { mpt_issuance_id: id, value: String(count) },
    Holder: holder,
    TransactionType: 'Clawback',
  };
};

const mptoken = v.object({
  Flags: v.optional(v.number()),
  MPTAmount: v.optional(v.string()),
  MPTokenIssuanceID: v.string(),
});

export const readVouchers = async (client: RpcClient, holder: string) =>
  (await readObjects(client, holder, 'mptoken')).flatMap((entry) => {
    const parsed = v.safeParse(mptoken, entry);

    if (!parsed.success) {
      return [];
    }

    const flags = parsed.output.Flags ?? 0;

    return [
      {
        /** The issuer's allowance; only meaningful for an issuance with lsfMPTRequireAuth. */
        allowed: (flags & LSF_MPT_AUTHORIZED) !== 0,
        count: BigInt(parsed.output.MPTAmount ?? '0'),
        id: parsed.output.MPTokenIssuanceID,
        locked: (flags & LSF_MPT_LOCKED) !== 0,
      },
    ];
  });

const metadataLinks = v.object({
  uris: v.optional(v.array(v.object({ uri: v.optional(v.string()) }))),
  us: v.optional(v.array(v.object({ u: v.optional(v.string()) }))),
});

const issuance = v.object({ MPTokenMetadata: v.string(), Sequence: v.number() });

const linksMatching = (metadata: string, matches: (link: string) => boolean) => {
  try {
    const parsed = v.safeParse(metadataLinks, JSON.parse(utf8FromHex(metadata) ?? ''));

    return (
      parsed.success &&
      [
        ...(parsed.output.us ?? []).map((entry) => entry.u),
        ...(parsed.output.uris ?? []).map((entry) => entry.uri),
      ].some((link) => link !== undefined && matches(link))
    );
  } catch {
    return false;
  }
};

/** Newest issuance on `account` whose metadata has a link that `matches`, as an issuance id, or null. */
const newestLinkedIssuance = (
  issuances: ReadonlyArray<unknown>,
  account: string,
  matches: (link: string) => boolean,
): string | null => {
  const sequences = issuances.flatMap((entry) => {
    const parsed = v.safeParse(issuance, entry);

    return parsed.success && linksMatching(parsed.output.MPTokenMetadata, matches)
      ? [parsed.output.Sequence]
      : [];
  });

  return sequences.length > 0 ? issuanceId(Math.max(...sequences), account) : null;
};

/**
 * A box's voucher, from the box account's MPT issuances on the ledger: the one whose metadata links back to this box
 * (the test fixture `voucherMetadata`), the newest if there are several. Only the box's key can create an issuance on its account, so
 * no database row is needed to say which voucher is the box's. The host in the link is not compared: a box issued
 * on another origin of the same app is still this box.
 */
export const campaignVoucher = (
  issuances: ReadonlyArray<unknown>,
  account: string,
  campaignId: string,
): string | null =>
  newestLinkedIssuance(issuances, account, (link) => link.endsWith(`/c/${campaignId}`));

export const readCampaignVoucher = async (client: RpcClient, account: string, campaignId: string) =>
  campaignVoucher(await readObjects(client, account, 'mpt_issuance'), account, campaignId);

/** Newest standalone MPT voucher issuance on a dedicated voucher issuer account (independent of any donation box). */
export const programVoucher = (issuances: ReadonlyArray<unknown>, issuer: string): string | null =>
  newestLinkedIssuance(issuances, issuer, (link) => link.endsWith(`/vouchers?issuer=${issuer}`));

export const readProgramVoucher = async (client: RpcClient, issuer: string) =>
  programVoucher(await readObjects(client, issuer, 'mpt_issuance'), issuer);

const voucherFundSchema = v.object({
  box: v.string(),
  issuer: v.string(),
  note: v.optional(v.string()),
});

/**
 * Funds a dedicated MPT voucher issuer account from a donation box account, keeping donation custody and prepaid
 * voucher issuance/Clawback on separate XRPL accounts while linking them on-ledger via a `voucher-fund` memo.
 */
export const fundVoucherIssuerTx = ({
  boxAccount,
  campaignId,
  drops,
  note,
  voucherIssuer,
}: {
  boxAccount: string;
  campaignId: string;
  drops: bigint;
  note?: string;
  voucherIssuer: string;
}): TxJson => {
  if (boxAccount === voucherIssuer) {
    throw new Error('Voucher issuer must be a separate XRPL account from the donation box.');
  }

  if (drops <= 0n) {
    throw new Error('Funding amount must be positive.');
  }

  const trimmedNote = note?.trim();

  return {
    Account: boxAccount,
    Amount: String(drops),
    Destination: voucherIssuer,
    Memos: [
      trimmedNote
        ? memo('voucher-fund', {
            box: campaignId,
            issuer: voucherIssuer,
            note: trimmedNote.slice(0, 120),
          })
        : memo('voucher-fund', { box: campaignId, issuer: voucherIssuer }),
    ],
    TransactionType: 'Payment',
  };
};

export type VoucherFunding = {
  campaignId: string;
  drops: bigint;
  from: string;
  hash: string;
  note: string | null;
};

const xrpPayment = v.object({
  meta: v.object({
    delivered_amount: v.string(),
    TransactionResult: v.literal('tesSUCCESS'),
  }),
  validated: v.literal(true),
});

/**
 * Reads validated funding payments into this voucher issuer account. A `voucher-fund` memo names a box, but the
 * sender is the only proof of who paid, so each row keeps `from` for the caller to match against that box's account.
 */
export const voucherFundingTransfers = (
  issuer: string,
  entries: ReadonlyArray<AccountTxEntry>,
): Array<VoucherFunding> =>
  entries.flatMap((entry) => {
    const settled = v.safeParse(xrpPayment, entry);
    const tx = entry.tx_json ?? entry.tx;
    const hash = entry.hash ?? tx?.hash;

    if (
      !settled.success ||
      !tx?.Account ||
      !hash ||
      tx.TransactionType !== 'Payment' ||
      tx.Destination !== issuer ||
      !/^\d+$/.test(settled.output.meta.delivered_amount)
    ) {
      return [];
    }

    const funding = readMemo(tx, 'voucher-fund', voucherFundSchema);

    if (!funding || funding.issuer !== issuer) {
      return [];
    }

    return [
      {
        campaignId: funding.box,
        drops: BigInt(settled.output.meta.delivered_amount),
        from: tx.Account,
        hash,
        note: funding.note ?? null,
      },
    ];
  });

const termsInfo = v.object({
  box: v.optional(v.string()),
  expires: v.optional(v.number()),
  face: v.optional(v.object({ currency: v.string(), value: v.string() })),
});

// XLS-89 allows long or compact keys; read both.
const metadataTerms = v.object({
  additional_info: v.optional(termsInfo),
  ai: v.optional(termsInfo),
  n: v.optional(v.string()),
  name: v.optional(v.string()),
});

export type VoucherTerms = {
  /** The donation box the issuance names; it is this box's voucher only with the box's own funding payment too. */
  box: string | null;
  /** Ripple epoch seconds after which unspent vouchers go back to the pool; null = never. */
  expiresAtRipple: number | null;
  /** What one voucher is worth to a shop in XRP drops; null for issuances made before face values. */
  faceDrops: bigint | null;
  name: string | null;
};

const NO_TERMS: VoucherTerms = { box: null, expiresAtRipple: null, faceDrops: null, name: null };

export const voucherTerms = (metadata: string | undefined): VoucherTerms => {
  try {
    const parsed = v.safeParse(metadataTerms, JSON.parse(utf8FromHex(metadata ?? '') ?? ''));

    if (!parsed.success) {
      return NO_TERMS;
    }

    const info = parsed.output.ai ?? parsed.output.additional_info;

    return {
      box: info?.box ?? null,
      expiresAtRipple: info?.expires ?? null,
      faceDrops: info?.face?.currency === 'XRP' ? parseXrp(info.face.value) : null,
      name: parsed.output.n ?? parsed.output.name ?? null,
    };
  } catch {
    return NO_TERMS;
  }
};

const issuanceEntry = v.object({
  node: v.object({
    Flags: v.optional(v.number()),
    MPTokenMetadata: v.optional(v.string()),
    OutstandingAmount: v.optional(v.string()),
  }),
});

export const readVoucherTerms = async (
  client: RpcClient,
  id: string,
): Promise<VoucherTerms & { locked: boolean; outstanding: bigint; requireAuth: boolean }> => {
  const { node } = v.parse(
    issuanceEntry,
    await client.request('ledger_entry', { ledger_index: 'validated', mpt_issuance: id }),
  );
  const flags = node.Flags ?? 0;

  return {
    ...voucherTerms(node.MPTokenMetadata),
    // The whole issuance is locked: no holder can pay anyone but the issuer.
    locked: (flags & LSF_MPT_LOCKED) !== 0,
    // Vouchers handed out and not yet back with the issuer.
    outstanding: BigInt(node.OutstandingAmount ?? '0'),
    requireAuth: (flags & LSF_MPT_REQUIRE_AUTH) !== 0,
  };
};

export const isVoucherExpired = (expiresAtRipple: number | null, now = new Date()) =>
  expiresAtRipple !== null && expiresAtRipple <= rippleTime(now);

const mptokenEntry = v.object({ node: v.object({ MPTAmount: v.optional(v.string()) }) });

/** What `holder` has left of this voucher; 0 when it never opted in or already gave the MPToken up. */
export const readVoucherBalance = async (
  client: RpcClient,
  id: string,
  holder: string,
): Promise<bigint> => {
  try {
    const { node } = v.parse(
      mptokenEntry,
      await client.request('ledger_entry', {
        ledger_index: 'validated',
        mptoken: { account: holder, mpt_issuance_id: id },
      }),
    );

    return BigInt(node.MPTAmount ?? '0');
  } catch (error) {
    if (error instanceof Error && isEntryMissing(error)) {
      return 0n;
    }

    throw error;
  }
};

const mptPayment = v.object({
  meta: v.object({
    delivered_amount: v.object({ mpt_issuance_id: v.string(), value: v.string() }),
    TransactionResult: v.literal('tesSUCCESS'),
  }),
  validated: v.literal(true),
});

export type ReturnedVoucher = { count: bigint; from: string; hash: string; redeemed: boolean };

const settledSuccess = v.object({
  meta: v.object({ TransactionResult: v.literal('tesSUCCESS') }),
  validated: v.literal(true),
});

const redeemedHashes = (issuer: string, entries: ReadonlyArray<AccountTxEntry>) => {
  const paid = new Set<string>();

  for (const entry of entries) {
    const tx = entry.tx_json ?? entry.tx;

    if (
      !v.safeParse(settledSuccess, entry).success ||
      tx?.TransactionType !== 'Payment' ||
      tx.Account !== issuer
    ) {
      continue;
    }

    const named = readMemo(tx, 'payout', redeemPayout);

    if (named) {
      paid.add(named.voucher.toUpperCase());
    }

    for (const item of tx.Memos ?? []) {
      if (item.Memo?.MemoType?.toUpperCase() === LEGACY_REDEEM_MEMO && item.Memo.MemoData) {
        paid.add(item.Memo.MemoData.toUpperCase());
      }
    }
  }

  return paid;
};

// Vouchers that came back to the issuer are what shops ask to exchange for XRP.
export const returnedVouchers = (
  issuer: string,
  id: string,
  entries: ReadonlyArray<AccountTxEntry>,
): Array<ReturnedVoucher> => {
  const paid = redeemedHashes(issuer, entries);

  return entries.flatMap((entry) => {
    const settled = v.safeParse(mptPayment, entry);
    const tx = entry.tx_json ?? entry.tx;
    const hash = entry.hash ?? tx?.hash;

    if (
      !settled.success ||
      !tx?.Account ||
      !hash ||
      tx.TransactionType !== 'Payment' ||
      tx.Destination !== issuer ||
      settled.output.meta.delivered_amount.mpt_issuance_id.toUpperCase() !== id.toUpperCase()
    ) {
      return [];
    }

    return [
      {
        count: BigInt(settled.output.meta.delivered_amount.value),
        from: tx.Account,
        hash,
        redeemed: paid.has(hash.toUpperCase()),
      },
    ];
  });
};

/** Whether a sender is a registered shop: an accepted, unexpired ECO_SHOP from the box. */
export const isRegisteredShop = (shop: Pick<Credential, 'accepted' | 'expired'> | null) =>
  shop !== null && shop.accepted && !shop.expired;

/** Only a registered shop is paid XRP for a returned voucher, and only once. A household that sent its vouchers straight back is not. */
export const canPayReturn = (
  voucher: Pick<ReturnedVoucher, 'redeemed'>,
  shop: Pick<Credential, 'accepted' | 'expired'> | null,
) => !voucher.redeemed && isRegisteredShop(shop);

export type VoucherHolder = {
  /** The issuer's allowance (lsfMPTAuthorized); only meaningful for an issuance with lsfMPTRequireAuth. */
  allowed: boolean;
  count: bigint;
  holder: string;
};

const holdersPage = v.object({
  ledger_index: v.optional(v.number()),
  marker: v.optional(v.unknown()),
  mptokens: v.array(
    v.object({
      account: v.string(),
      flags: v.optional(v.number()),
      mpt_amount: v.optional(v.string()),
    }),
  ),
});

// Clio's cap on one mpt_holders page.
const HOLDERS_PAGE = 100;

/**
 * Every account with an MPToken of this issuance, read from the ledger objects themselves (Clio's `mpt_holders`; xrpld
 * lacks it) instead of the issuer's payments: a holder another holder paid is listed too, however long the issuer's
 * history is.
 */
export const readVoucherHolders = async (
  client: RpcClient,
  id: string,
): Promise<Array<VoucherHolder>> => {
  const holders: Array<VoucherHolder> = [];
  let ledger: number | 'validated' = 'validated';
  let marker: unknown;

  do {
    const page: v.InferOutput<typeof holdersPage> = v.parse(
      holdersPage,
      await client.request('mpt_holders', {
        ledger_index: ledger,
        limit: HOLDERS_PAGE,
        marker,
        mpt_issuance_id: id,
      }),
    );

    for (const { account, flags = 0, mpt_amount = '0' } of page.mptokens) {
      holders.push({
        allowed: (flags & LSF_MPT_AUTHORIZED) !== 0,
        count: BigInt(mpt_amount),
        holder: account,
      });
    }

    // A marker belongs to the ledger it was read from; 'validated' may name a newer one on the next page.
    ledger = page.ledger_index ?? ledger;
    marker = page.marker;
  } while (marker !== undefined);

  return holders;
};

/**
 * Holders the issuer still allows although no accepted, unexpired ECO_UKETORI or ECO_SHOP of this issuer vouches for
 * them any more: it expired, was deleted or was never accepted. Until `withdrawHolderTx`, they can still receive and spend.
 */
export const endedHolders = ({
  credentials,
  holders,
  issuer,
}: {
  credentials: ReadonlyArray<Vouch>;
  holders: ReadonlyArray<VoucherHolder>;
  issuer: string;
}): Array<VoucherHolder> =>
  holders.filter(({ allowed, holder }) => allowed && !isVouched(credentials, issuer, holder));

type VoucherBalance = { count: bigint; holder: string };

/** The clawbacks that return expired vouchers to the pool: every unspent balance, to the exact count, except a
 * registered shop's, which is owed to it in XRP. Nothing at all before the expiry (or for a voucher that never expires). */
export const expiredClawbacks = ({
  expiresAtRipple,
  holders,
  now = new Date(),
  shops,
}: {
  expiresAtRipple: number | null;
  holders: ReadonlyArray<VoucherBalance>;
  now?: Date;
  /** Holders of this issuer's accepted, unexpired ECO_SHOP. */
  shops: ReadonlyArray<string>;
}): Array<VoucherBalance> =>
  isVoucherExpired(expiresAtRipple, now)
    ? holders.filter(({ count, holder }) => count > 0n && !shops.includes(holder))
    : [];

/**
 * Locks the whole issuance: no holder can pay another, while each can still pay the issuer, so a shop's redemption
 * Batch and the issuer's Clawback still work (proved on testnet, docs/tx/tokens.md).
 */
export const lockVoucherTx = ({ id, issuer }: { id: string; issuer: string }): TxJson => ({
  Account: issuer,
  Flags: TF_MPT_LOCK,
  MPTokenIssuanceID: id,
  TransactionType: 'MPTokenIssuanceSet',
});

/** The issuance is locked first, once (D): if a clawback after it fails, nothing that is left can be spent. */
export const expiredReturnTxs = ({
  clawbacks,
  id,
  issuer,
  locked,
}: {
  clawbacks: ReadonlyArray<VoucherBalance>;
  id: string;
  issuer: string;
  /** The issuance is already locked. */
  locked: boolean;
}): Array<TxJson> => [
  ...(locked ? [] : [lockVoucherTx({ id, issuer })]),
  ...clawbacks.map(({ count, holder }) => clawbackVoucherTx({ count, holder, id, issuer })),
];

const mptClawback = v.object({
  Account: v.string(),
  Amount: v.object({ mpt_issuance_id: v.string(), value: v.string() }),
  date: v.number(),
  Holder: v.string(),
  TransactionType: v.literal('Clawback'),
});

const settledClawback = v.object({
  meta: v.object({
    AffectedNodes: v.array(v.looseObject({})),
    TransactionResult: v.literal('tesSUCCESS'),
  }),
  validated: v.literal(true),
});

const mptokenFields = v.object({
  Account: v.string(),
  MPTAmount: v.optional(v.string()),
  MPTokenIssuanceID: v.string(),
});

const mptokenNode = v.union([
  v.object({
    ModifiedNode: v.object({
      FinalFields: mptokenFields,
      LedgerEntryType: v.literal('MPToken'),
      PreviousFields: v.optional(v.object({ MPTAmount: v.optional(v.string()) })),
    }),
  }),
  v.object({
    DeletedNode: v.object({
      FinalFields: mptokenFields,
      LedgerEntryType: v.literal('MPToken'),
    }),
  }),
]);

/** Actual MPT balance taken from `holder` for `id`, read from AffectedNodes. Clawback caps at the holder's
 * remaining balance when Amount exceeds it, so tx.Amount can overstate what moved. */
const clawedBackFromMeta = (nodes: ReadonlyArray<unknown>, holder: string, id: string): bigint => {
  const targetId = id.toUpperCase();
  let taken = 0n;

  for (const raw of nodes) {
    const parsed = v.safeParse(mptokenNode, raw);

    if (!parsed.success) {
      continue;
    }

    const node = parsed.output;
    const fields =
      'DeletedNode' in node ? node.DeletedNode.FinalFields : node.ModifiedNode.FinalFields;

    if (fields.Account !== holder || fields.MPTokenIssuanceID.toUpperCase() !== targetId) {
      continue;
    }

    const delta =
      'DeletedNode' in node
        ? BigInt(fields.MPTAmount ?? '0')
        : node.ModifiedNode.PreviousFields?.MPTAmount !== undefined
          ? BigInt(node.ModifiedNode.PreviousFields.MPTAmount) - BigInt(fields.MPTAmount ?? '0')
          : 0n;

    if (delta > 0n) {
      taken += delta;
    }
  }

  return taken;
};

/** How many of `holder`'s vouchers the issuer took back to the pool at or after the expiry. A clawback before it was
 * for misuse, not a return. */
export const returnedToPool = ({
  entries,
  expiresAtRipple,
  holder,
  id,
  issuer,
}: {
  entries: ReadonlyArray<AccountTxEntry>;
  expiresAtRipple: number | null;
  holder: string;
  id: string;
  issuer: string;
}): bigint => {
  if (expiresAtRipple === null) {
    return 0n;
  }

  let total = 0n;

  for (const entry of entries) {
    const settled = v.safeParse(settledClawback, entry);
    const tx = v.safeParse(mptClawback, entry.tx_json ?? entry.tx);

    if (
      settled.success &&
      tx.success &&
      tx.output.Account === issuer &&
      tx.output.Holder === holder &&
      tx.output.Amount.mpt_issuance_id.toUpperCase() === id.toUpperCase() &&
      tx.output.date >= expiresAtRipple
    ) {
      total += clawedBackFromMeta(settled.output.meta.AffectedNodes, holder, id);
    }
  }

  return total;
};

// Two inners, the Batch's own two base fees, and one for the issuer's BatchSigner (XLS-56).
const REDEMPTION_FEE_UNITS = 5n;

const asInner = (tx: TxJson): TxJson => ({
  ...tx,
  Fee: '0',
  Flags: INNER_BATCH_TXN,
  SigningPubKey: '',
  SourceTag: XRPECO_SOURCE_TAG,
});

/**
 * The shop's redemption request (C): one ALL_OR_NOTHING Batch from the shop holding the vouchers it returns to the
 * issuer (they burn there) and the issuer's count × face XRP to the shop, whose payout memo names the returned
 * vouchers' transaction. The shop signs the outer; the issuer consents with a BatchSigner, so both legs land or none.
 */
export const redemptionBatchTx = ({
  baseFee,
  count,
  faceDrops,
  id,
  issuer,
  issuerSequence,
  lastLedgerSequence,
  shop,
  shopSequence,
}: {
  baseFee: bigint;
  count: bigint;
  faceDrops: bigint;
  id: string;
  issuer: string;
  issuerSequence: number;
  lastLedgerSequence: number;
  shop: string;
  shopSequence: number;
}): TxJson => {
  if (count <= 0n) {
    throw new Error('Voucher count must be positive.');
  }

  const returned = asInner({
    ...sendVoucherTx({ count, from: shop, id, to: issuer }),
    Sequence: shopSequence + 1,
  });

  const payout = asInner({
    Account: issuer,
    Amount: String(count * faceDrops),
    Destination: shop,
    Memos: [redeemMemo(hashTransaction(encode(returned)))],
    Sequence: issuerSequence,
    TransactionType: 'Payment',
  });

  return {
    Account: shop,
    Fee: String(baseFee * REDEMPTION_FEE_UNITS),
    Flags: BATCH_MODE.ALL_OR_NOTHING,
    LastLedgerSequence: lastLedgerSequence,
    RawTransactions: [{ RawTransaction: returned }, { RawTransaction: payout }],
    Sequence: shopSequence,
    SourceTag: XRPECO_SOURCE_TAG,
    TransactionType: 'Batch',
  };
};

export type RedemptionRequest = {
  count: bigint;
  drops: bigint;
  /** The issuer's Sequence the payout inner uses. */
  issuerSequence: number;
  lastLedgerSequence: number;
  shop: string;
  /** The shop's Sequence the outer Batch uses; its own inner uses the next one. */
  shopSequence: number;
};

const innersOf = (tx: TxJson): Array<TxJson> =>
  Array.isArray(tx.RawTransactions)
    ? tx.RawTransactions.map((entry: { RawTransaction: TxJson }) => entry.RawTransaction)
    : [];

const redemptionCount = v.object({
  Amount: v.object({ value: v.pipe(v.string(), v.regex(/^[1-9]\d{0,15}$/)) }),
});

/**
 * What the issuer checks before co-signing a shop's request: the shop signed it, and it is exactly the Batch
 * `redemptionBatchTx` builds for this voucher and face value, rebuilt from the request's own count and sequences.
 * Anything else in it (another amount, payee, issuance, mode or an extra transaction) is refused.
 */
export const readRedemptionRequest = (
  blob: string,
  { faceDrops, id, issuer }: { faceDrops: bigint; id: string; issuer: string },
): RedemptionRequest => {
  const tx = decode(blob);
  const [returned, payout] = innersOf(tx);
  const counted = v.safeParse(redemptionCount, returned);

  if (tx.TransactionType !== 'Batch' || !returned || !payout || !counted.success) {
    throw new Error('This is not a voucher redemption request.');
  }

  if (!verifyTransaction(blob) || !signerMatchesAccount(blob)) {
    throw new Error('The shop’s signature does not match this request.');
  }

  const count = BigInt(counted.output.Amount.value);
  const shop = String(tx.Account);

  const expected = redemptionBatchTx({
    baseFee: 1n,
    count,
    faceDrops,
    id,
    issuer,
    issuerSequence: Number(payout.Sequence),
    lastLedgerSequence: 0,
    shop,
    shopSequence: Number(tx.Sequence),
  });

  const wanted = innersOf(expected).map((inner) => encode(inner));
  const got = innersOf(tx).map((inner) => encode(inner));

  if (
    Number(tx.Flags) !== expected.Flags ||
    got.length !== wanted.length ||
    got.some((inner, index) => inner !== wanted[index])
  ) {
    throw new Error('This request does not trade the vouchers for exactly their face value.');
  }

  return {
    count,
    drops: count * faceDrops,
    issuerSequence: Number(payout.Sequence),
    lastLedgerSequence: Number(tx.LastLedgerSequence),
    shop,
    shopSequence: Number(tx.Sequence),
  };
};

/**
 * Whether a signed request can still land: each inner uses its own account's Sequence (XLS-56), so once the issuer or
 * the shop sends anything else, or its LastLedgerSequence passes, it can never apply and the shop must sign a new one.
 */
export const isRedemptionCurrent = (
  request: Pick<RedemptionRequest, 'issuerSequence' | 'lastLedgerSequence' | 'shopSequence'>,
  now: { issuerSequence: number; ledger: number; shopSequence: number },
) =>
  request.issuerSequence === now.issuerSequence &&
  request.shopSequence === now.shopSequence &&
  now.ledger <= request.lastLedgerSequence;

const nextSequence = v.object({
  account_data: v.object({ Sequence: v.number() }),
  ledger_current_index: v.number(),
});

// ponytail: one pending request per issuer Sequence, so of two shops' requests signed against the same one only the
// first approved can land. A Ticket per request for the payout inner would let them land in any order.
export const readRedemptionCurrent = async (
  client: RpcClient,
  request: Pick<
    RedemptionRequest,
    'issuerSequence' | 'lastLedgerSequence' | 'shop' | 'shopSequence'
  >,
  issuer: string,
) => {
  const next = async (account: string) =>
    v.parse(
      nextSequence,
      await client.request('account_info', { account, ledger_index: 'current' }),
    );
  const [issuerNow, shopNow] = await Promise.all([next(issuer), next(request.shop)]);

  return isRedemptionCurrent(request, {
    issuerSequence: issuerNow.account_data.Sequence,
    ledger: issuerNow.ledger_current_index,
    shopSequence: shopNow.account_data.Sequence,
  });
};

const landedTx = v.object({
  meta: v.object({ TransactionResult: v.string() }),
  validated: v.optional(v.boolean()),
});

/**
 * Whether a request that is no longer current already landed: the payout inner is its own transaction on the ledger,
 * with a hash fixed by the request alone. Only the node saying it has no such transaction counts as not landed.
 */
export const readRedemptionLanded = async (client: RpcClient, blob: string) => {
  const payout = innersOf(decode(blob))[1];

  if (!payout) {
    return false;
  }

  try {
    const found = v.parse(
      landedTx,
      await client.request('tx', { transaction: hashTransaction(encode(payout)) }),
    );

    return found.validated === true && found.meta.TransactionResult === 'tesSUCCESS';
  } catch (error) {
    if (isTxNotFound(error)) {
      return false;
    }

    throw error;
  }
};

/** The shop's signed request with the issuer's BatchSigner added; the shop's signature does not cover BatchSigners. */
export const approveRedemption = (blob: string, signer: BatchSignerEntry) =>
  encode({ ...decode(blob), BatchSigners: [signer] });

/** Submits an approved redemption; each result is one leg, and under ALL_OR_NOTHING both succeed or both are null. */
export const submitRedemption = (client: RpcClient, blob: string): Promise<Array<InnerResult>> =>
  submitSignedBatch(
    client,
    blob,
    innersOf(decode(blob)).map((inner) => hashTransaction(encode(inner))),
  );

/**
 * What a submitted ALL_OR_NOTHING redemption did. The ledger records no inner it did not apply, so a refusal reads as
 * skipped (null) legs without a code of their own; 'unknown' means a leg's outcome could not be read.
 */
export const redemptionOutcome = (results: ReadonlyArray<InnerResult>) =>
  results.every(({ result }) => result === 'tesSUCCESS')
    ? 'paid'
    : results.some(({ result }) => result === 'unknown')
      ? 'unknown'
      : 'refused';

/**
 * "This box's voucher" (E): the issuance names the box in its metadata, and the box's own account paid this issuer a
 * `voucher-fund` naming the box. Either alone can be written by anyone: any issuer can name any box, and the memo
 * only counts when the box's account sent it.
 */
export const isBoxVoucher = ({
  box,
  fundings,
  terms,
}: {
  box: { account: string; id: string };
  fundings: ReadonlyArray<VoucherFunding>;
  terms: Pick<VoucherTerms, 'box'>;
}) =>
  terms.box === box.id &&
  fundings.some((funding) => funding.campaignId === box.id && funding.from === box.account);

/** Issuers this box's own account paid a `voucher-fund` naming the box, in the order of `entries`, once each. */
export const boxFundedIssuers = (
  box: { account: string; id: string },
  entries: ReadonlyArray<AccountTxEntry>,
): Array<string> => {
  const issuers = new Set<string>();

  for (const entry of entries) {
    const tx = entry.tx_json ?? entry.tx;

    if (tx?.Account !== box.account || typeof tx.Destination !== 'string') {
      continue;
    }

    if (voucherFundingTransfers(tx.Destination, [entry]).some((row) => row.campaignId === box.id)) {
      issuers.add(tx.Destination);
    }
  }

  return [...issuers];
};

/**
 * Whole percent of the outstanding vouchers the issuer can pay at face value now: its free XRP (after base and owner
 * reserves) over OutstandingAmount × face, capped at 100. Null when nothing is outstanding.
 */
export const payableShare = ({
  availableDrops,
  faceDrops,
  outstanding,
}: {
  availableDrops: bigint;
  faceDrops: bigint;
  outstanding: bigint;
}): number | null => {
  const owed = outstanding * faceDrops;

  if (owed <= 0n) {
    return null;
  }

  const percent = (availableDrops * 100n) / owed;

  return Number(percent > 100n ? 100n : percent);
};

// useBook's `truncated`: the page cap was hit and the ledger still has older entries.
const readNewestTx = async (client: RpcClient, account: string) => {
  let truncated = false;

  const entries = await readAccountTx(client, account, MAX_PAGES, (_entries, more) => {
    truncated = more;
  });

  return { entries, truncated };
};

/** The `voucher-fund` payments into this issuer from its newest entries; `truncated` when older ones were not read. */
export const readVoucherFundings = async (client: RpcClient, issuer: string) => {
  const { entries, truncated } = await readNewestTx(client, issuer);

  return { rows: voucherFundingTransfers(issuer, entries), truncated };
};

// ponytail: the box's newest ACCOUNT_TX_MAX entries and its first few funded issuers, labelled partial past either.
// The box naming its issuers in its own DID document (XLS-40) would make this one ledger read.
const BOX_ISSUERS_MAX = 3;

export type BoxVoucher = {
  availableDrops: bigint;
  faceDrops: bigint | null;
  id: string;
  issuer: string;
  name: string | null;
  outstanding: bigint;
  share: number | null;
};

/**
 * The program vouchers that count as this box's (`isBoxVoucher`), with how much of them the issuer can pay. `partial`
 * when the box's history goes on past what was read or it funded more issuers than are looked up: one may be missing.
 */
export const readBoxVouchers = async (
  client: RpcClient,
  box: { account: string; id: string },
): Promise<{ partial: boolean; vouchers: Array<BoxVoucher> }> => {
  const { entries, truncated } = await readNewestTx(client, box.account);
  const funded = boxFundedIssuers(box, entries);

  const found = await Promise.all(
    funded.slice(0, BOX_ISSUERS_MAX).map(async (issuer): Promise<BoxVoucher | null> => {
      const id = await readProgramVoucher(client, issuer);

      if (!id) {
        return null;
      }

      const [terms, state] = await Promise.all([
        readVoucherTerms(client, id),
        readAccount(client, issuer),
      ]);

      if (!isBoxVoucher({ box, fundings: voucherFundingTransfers(issuer, entries), terms })) {
        return null;
      }

      const availableDrops = spendable(state);

      return {
        availableDrops,
        faceDrops: terms.faceDrops,
        id,
        issuer,
        name: terms.name,
        outstanding: terms.outstanding,
        share:
          terms.faceDrops === null
            ? null
            : payableShare({
                availableDrops,
                faceDrops: terms.faceDrops,
                outstanding: terms.outstanding,
              }),
      };
    }),
  );

  return {
    partial: truncated || funded.length > BOX_ISSUERS_MAX,
    vouchers: found.filter((voucher) => voucher !== null),
  };
};
