import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import type { CampaignKind } from '../../db/schema.ts';
import { mapLimit } from '../lib/mapLimit.ts';
import { isMissing, type LedgerIndex } from './account.ts';
import { hexUtf8, utf8FromHex } from './hex.ts';
import { formatXrp } from './network.ts';
import { formatMicro } from './rlusd.ts';

/** XLS-46 DynamicNFT flag (`tfMutable`): allows the issuer (here the donor's own wallet) to update the URI via NFTokenModify. */
export const TF_MUTABLE = 16;

/** Stable taxon for per-box xrpeco Hanko stamps (ASCII "HNK" = 0x484E4B); distinct from legacy whole-book NFTs ("ECO"). */
export const HANKO_STAMP_TAXON = 0x48_4e_4b;

// XRPL caps NFToken URI at 256 bytes.
const URI_MAX_BYTES = 256;

// XLS-24: every art/collectible NFT names the art.v0 nftType and this exact schema CID (the schema's content never
// changes, so its IPFS hash is the same for every issuer). Wallets and explorers match on both.
export const ART_V0_SCHEMA = 'ipfs://QmNpi8rcXEkohca8iXu7zysKKSJYqCvBJn3xJwga8jXqWU';

export type StampCurrencyTotals = {
  count: number;
  drops: bigint;
  micro: bigint;
};

export type HankoStampState = {
  arrived: StampCurrencyTotals;
  held: StampCurrencyTotals;
  released: StampCurrencyTotals;
  reported: boolean;
  returned: StampCurrencyTotals;
};

export type HankoStampNft = {
  boxId: string;
  /** True only when the metadata's bytes were checked against the stamp's raw-codec CID. */
  contentVerified: boolean;
  flags: number;
  /** The state the stamp was last written with; null for an old URL stamp without `s`. */
  stateTag: string | null;
  tokenId: string;
  uri: string;
};

/** A stamp token whose metadata could not be read: its box is unknown, so it may be any box's stamp. */
export type UnreadableStamp = { tokenId: string; uri: string };

export type HankoStampBook = {
  stamps: Map<string, HankoStampNft>;
  unreadable: Array<UnreadableStamp>;
};

/** Where stamps are read from: the IPFS gateway for `ipfs://` stamps, and the hosts a URL stamp may name. */
export type HankoStampSite = { gateway: string; siteHosts: ReadonlyArray<string> };

const encodeBucket = (totals: StampCurrencyTotals) =>
  totals.count === 0 && totals.drops === 0n && totals.micro === 0n
    ? ''
    : `${totals.count.toString(36)}.${totals.drops.toString(36)}.${totals.micro.toString(36)}`;

/**
 * Bijective compact encoding of a stamp's on-ledger state so `NFTokenModify` writes a new URI whenever gifts,
 * escrow states, or report verification change. Never trusted by `/api/hanko-nft`, which recomputes from ledger/D1.
 */
export const hankoStampStateTag = (state: HankoStampState): string =>
  [
    encodeBucket(state.arrived),
    encodeBucket(state.held),
    encodeBucket(state.released),
    encodeBucket(state.returned),
    state.reported ? '1' : '0',
  ].join('-');

/** Compact metadata URL stored in a per-stamp DynamicNFT's on-chain URI field when the stamp could not be pinned. */
export const hankoStampUri = (
  origin: string,
  address: string,
  boxId: string,
  state: HankoStampState,
) => {
  const base = origin.replace(/\/$/, '');
  const params = new URLSearchParams({
    address,
    box: boxId,
    s: hankoStampStateTag(state),
  });

  return `${base}/api/hanko-nft?${params.toString()}`;
};

type StampKey = { address: string; boxId: string; stateTag: string | null };

const IPFS_URI = /^ipfs:\/\/(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{50,100})$/;

/**
 * What a per-stamp URI says: an `ipfs://` CID whose metadata names the box, or a URL on one of `siteHosts` that names it
 * in its query. A URL on any other host is not an xrpeco stamp.
 */
export const parseHankoStampUri = (
  uri: string,
  siteHosts: ReadonlyArray<string>,
): ({ kind: 'url' } & StampKey) | { cid: string; kind: 'ipfs' } | null => {
  const cid = IPFS_URI.exec(uri)?.[1];

  if (cid) {
    return { cid, kind: 'ipfs' };
  }

  try {
    const url = new URL(uri);
    const address = url.searchParams.get('address');
    const boxId = url.searchParams.get('box');

    if (
      !siteHosts.includes(url.host.toLowerCase()) ||
      url.pathname !== '/api/hanko-nft' ||
      !address ||
      !boxId
    ) {
      return null;
    }

    return { address, boxId, kind: 'url', stateTag: url.searchParams.get('s') };
  } catch {
    return null;
  }
};

/** Where a stamp's metadata JSON can be opened: the gateway copy of an `ipfs://` URI, or the URL itself. */
export const hankoStampMetadataUrl = (uri: string, gateway: string) => {
  const cid = IPFS_URI.exec(uri)?.[1];

  return cid ? `${gateway.replace(/\/+$/, '')}/${cid}` : uri;
};

export type StampAction = 'mint' | 'none' | 'update';

/**
 * What the holder may do with one box's stamp. While any stamp of the wallet is unreadable, none is minted: the
 * unreadable one may be this box's.
 */
export const stampAction = ({
  latestStateTag,
  nft,
  unreadable,
}: {
  latestStateTag: string;
  nft: HankoStampNft | null;
  unreadable: number;
}): StampAction => {
  if (nft) {
    return nft.stateTag === latestStateTag ? 'none' : 'update';
  }

  return unreadable === 0 ? 'mint' : 'none';
};

const formatCurrencyPair = ({ drops, micro }: Pick<StampCurrencyTotals, 'drops' | 'micro'>) => {
  const parts: Array<string> = [];

  if (drops > 0n) {
    parts.push(`${formatXrp(drops)} XRP`);
  }

  if (micro > 0n) {
    parts.push(`${formatMicro(micro)} RLUSD`);
  }

  return parts.length > 0 ? parts.join(' / ') : '0 XRP';
};

/**
 * XLS-24 art.v0 metadata for one donation-box stamp (御朱印). XRP and RLUSD are always reported separately and
 * never added together.
 */
export const hankoStampMetadata = ({
  address,
  box,
  ledger,
  origin,
  state,
}: {
  address: string;
  box: { account: string; id: string; kind: CampaignKind; title: string };
  /** The history the state was counted from: absent when it came from the D1 copy instead of the ledger. */
  ledger?: { giftsDigest: string; lastLedgerIndex: number };
  origin: string;
  state: HankoStampState;
}) => {
  const base = origin.replace(/\/$/, '');
  const imageParams = new URLSearchParams({
    address,
    box: box.id,
    format: 'svg',
    s: hankoStampStateTag(state),
  });

  const hasPledges =
    box.kind === 'SONAE' ||
    state.held.count > 0 ||
    state.released.count > 0 ||
    state.returned.count > 0;

  const attributes: Array<{ trait_type: string; value: number | string }> = [
    { trait_type: 'Donation Box', value: box.title },
    { trait_type: 'Box ID', value: box.id },
    { trait_type: 'Box Kind', value: box.kind },
    { trait_type: 'Arrived Gifts', value: state.arrived.count },
    { trait_type: 'Arrived XRP', value: formatXrp(state.arrived.drops) },
    { trait_type: 'Arrived RLUSD', value: formatMicro(state.arrived.micro) },
  ];

  if (hasPledges) {
    attributes.push(
      { trait_type: 'Held Pledges', value: state.held.count },
      { trait_type: 'Held XRP', value: formatXrp(state.held.drops) },
    );

    if (state.held.micro > 0n) {
      attributes.push({ trait_type: 'Held RLUSD', value: formatMicro(state.held.micro) });
    }

    attributes.push(
      { trait_type: 'Released Pledges', value: state.released.count },
      { trait_type: 'Released XRP', value: formatXrp(state.released.drops) },
    );

    if (state.released.micro > 0n) {
      attributes.push({ trait_type: 'Released RLUSD', value: formatMicro(state.released.micro) });
    }

    attributes.push(
      { trait_type: 'Returned Pledges', value: state.returned.count },
      { trait_type: 'Returned XRP', value: formatXrp(state.returned.drops) },
    );

    if (state.returned.micro > 0n) {
      attributes.push({ trait_type: 'Returned RLUSD', value: formatMicro(state.returned.micro) });
    }
  }

  attributes.push(
    { trait_type: 'Report Verified', value: state.reported ? 'Yes' : 'No' },
    { trait_type: 'Standard', value: 'XLS-46 DynamicNFT' },
    // Anyone can mint a token whose URI names another account. The stamp is genuine only when the token's Issuer is
    // this same account, which a reader checks on the ledger.
    { trait_type: 'Giver', value: address },
    { trait_type: 'Check', value: 'Genuine only if the NFToken Issuer equals Giver' },
    { trait_type: 'State Tag', value: hankoStampStateTag(state) },
    { trait_type: 'Box Address', value: box.account },
  );

  if (ledger) {
    attributes.push(
      { trait_type: 'Last Ledger Index', value: ledger.lastLedgerIndex },
      { trait_type: 'Gifts SHA-256', value: ledger.giftsDigest },
    );
  }

  const summaryParts: Array<string> = [];

  if (state.arrived.count > 0) {
    summaryParts.push(`到着済 ${state.arrived.count}件（${formatCurrencyPair(state.arrived)}）`);
  }

  if (state.held.count > 0) {
    summaryParts.push(`預かり中 ${state.held.count}件（${formatCurrencyPair(state.held)}）`);
  }

  if (state.released.count > 0) {
    summaryParts.push(
      `箱へ送金済 ${state.released.count}件（${formatCurrencyPair(state.released)}）`,
    );
  }

  if (state.returned.count > 0) {
    summaryParts.push(`返還済 ${state.returned.count}件（${formatCurrencyPair(state.returned)}）`);
  }

  const stateLine = summaryParts.length > 0 ? summaryParts.join('・') : '記録なし';
  const reportLine = state.reported ? '使い道の報告は台帳で確認済。' : '使い道の報告は未確認。';

  return {
    attributes,
    collection: { family: 'xrpeco', name: 'xrpeco 御朱印' },
    description: `xrpeco「${box.title}」の御朱印 (XLS-46 DynamicNFT)。${stateLine}。${reportLine}`,
    external_url: `${base}/hanko?address=${encodeURIComponent(address)}`,
    image: `${base}/api/hanko-nft?${imageParams.toString()}`,
    name: `xrpeco 御朱印 · ${box.title}`,
    nftType: 'art.v0',
    schema: ART_V0_SCHEMA,
  };
};

export const encodeUri = (uri: string) => {
  const hex = hexUtf8(uri);

  if (hex.length / 2 > URI_MAX_BYTES) {
    throw new Error('The NFToken URI is over 256 bytes.');
  }

  return hex;
};

/**
 * Mints an XLS-46 DynamicNFT for one donation-box stamp: only `tfMutable`. Without `tfTransferable` it can still move to
 * or from its issuer (the donor), never on to a third party; no TransferFee, no burn by others.
 */
export const mintHankoStampTx = ({ account, uri }: { account: string; uri: string }): TxJson => ({
  Account: account,
  Flags: TF_MUTABLE,
  NFTokenTaxon: HANKO_STAMP_TAXON,
  TransactionType: 'NFTokenMint',
  URI: encodeUri(uri),
});

export const modifyHankoStampTx = ({
  account,
  tokenId,
  uri,
}: {
  account: string;
  tokenId: string;
  uri: string;
}): TxJson => ({
  Account: account,
  NFTokenID: tokenId,
  TransactionType: 'NFTokenModify',
  URI: encodeUri(uri),
});

export const accountNftsResponse = v.object({
  account_nfts: v.array(
    v.object({
      Flags: v.number(),
      Issuer: v.optional(v.string()),
      NFTokenID: v.string(),
      NFTokenTaxon: v.number(),
      URI: v.optional(v.string()),
    }),
  ),
  ledger_index: v.optional(v.number()),
  marker: v.optional(v.unknown()),
});

/**
 * Resolves once `account`'s validated NFTs list `uri` (on `tokenId`, or on any token for a mint), or once `waitMs` runs
 * out. The send already waited for the node's validated ledger (awaitLedger), yet a re-read right after an update still
 * showed the old URI, so the stamp kept offering "Update stamp"; this waits for the written URI itself. Never throws:
 * the send already succeeded. ponytail: first page (400 NFTs) only; a bigger wallet just waits the full `waitMs`.
 */
export const awaitStampUri = async (
  client: RpcClient,
  { account, tokenId, uri }: { account: string; tokenId: string | null; uri: string },
  { lookEveryMs = 1000, waitMs = 20_000 }: { lookEveryMs?: number; waitMs?: number } = {},
) => {
  const written = encodeUri(uri).toUpperCase();
  const deadline = Date.now() + waitMs;

  for (;;) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const read = await client
      .request('account_nfts', { account, ledger_index: 'validated', limit: 400 })
      .then((answer) => v.parse(accountNftsResponse, answer))
      .catch(() => null);

    const listed = read?.account_nfts.some(
      (nft) =>
        (tokenId === null || nft.NFTokenID === tokenId) && nft.URI?.toUpperCase() === written,
    );

    if (listed || Date.now() + lookEveryMs > deadline) {
      return;
    }

    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, lookEveryMs));
  }
};

const stampMetadata = v.object({
  attributes: v.array(
    v.object({ trait_type: v.string(), value: v.union([v.string(), v.number()]) }),
  ),
});

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567';

// RFC 4648 base32, lowercase, unpadded: a CIDv1 after its multibase `b`. IPFS_URI already admits only these letters.
const base32Bytes = (text: string) => {
  const bytes: Array<number> = [];
  let bits = 0;
  let value = 0;

  for (const char of text) {
    value = ((value << 5) | BASE32.indexOf(char)) & 0xff_ff;
    bits += 5;

    if (bits >= 8) {
      bits -= 8;
      bytes.push((value >>> bits) & 0xff);
    }
  }

  return bytes;
};

// CIDv1, raw codec (0x55), sha2-256 multihash (0x12) of 32 bytes: each a one-byte varint, then the digest.
const RAW_SHA256_PREFIX = [0x01, 0x55, 0x12, 0x20];

// Any other CID (dag-pb, CIDv0) hashes a UnixFS node rather than the bytes a gateway answers, and rebuilding that node
// is not cheap, so those stay unchecked.
const rawSha256Digest = (cid: string) => {
  const bytes = cid.startsWith('b') ? base32Bytes(cid.slice(1)) : [];

  return bytes.length === 36 && RAW_SHA256_PREFIX.every((byte, index) => bytes[index] === byte)
    ? bytes.slice(4)
    : null;
};

// Null for any failure (gateway down, timeout, bytes that do not hash to the CID, not the stamp JSON): the caller lists
// the token as unreadable.
const readStampMetadata = async (
  url: string,
  cid: string,
): Promise<(StampKey & { contentVerified: boolean }) | null> => {
  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });

    if (!response.ok) {
      return null;
    }

    const bytes = new Uint8Array(await response.arrayBuffer());
    const digest = rawSha256Digest(cid);

    if (digest) {
      const actual = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));

      if (!digest.every((byte, index) => actual[index] === byte)) {
        return null;
      }
    }

    const parsed = v.safeParse(stampMetadata, JSON.parse(new TextDecoder().decode(bytes)));

    if (!parsed.success) {
      return null;
    }

    const trait = (name: string) => {
      const value = parsed.output.attributes.find(({ trait_type }) => trait_type === name)?.value;

      return typeof value === 'string' && value !== '' ? value : null;
    };
    const address = trait('Giver');
    const boxId = trait('Box ID');
    const stateTag = trait('State Tag');

    return address && boxId && stateTag
      ? { address, boxId, contentVerified: digest !== null, stateTag }
      : null;
  } catch {
    return null;
  }
};

type StampToken = {
  flags: number;
  parsed: NonNullable<ReturnType<typeof parseHankoStampUri>>;
  tokenId: string;
  uri: string;
};

const readStampTokens = async (
  client: RpcClient,
  account: string,
  siteHosts: ReadonlyArray<string>,
): Promise<Array<StampToken>> => {
  const tokens: Array<StampToken> = [];

  try {
    let ledger: LedgerIndex = 'validated';
    let marker: unknown;

    for (let page = 0; page < 10; page++) {
      const response: v.InferOutput<typeof accountNftsResponse> = v.parse(
        accountNftsResponse,
        await client.request('account_nfts', {
          account,
          ledger_index: ledger,
          limit: 400,
          marker,
        }),
      );

      for (const nft of response.account_nfts) {
        if (
          nft.NFTokenTaxon !== HANKO_STAMP_TAXON ||
          (nft.Flags & TF_MUTABLE) === 0 ||
          (nft.Issuer !== undefined && nft.Issuer !== account) ||
          !nft.URI
        ) {
          continue;
        }

        const uri = utf8FromHex(nft.URI);
        const parsed = uri ? parseHankoStampUri(uri, siteHosts) : null;

        if (uri && parsed) {
          tokens.push({ flags: nft.Flags, parsed, tokenId: nft.NFTokenID, uri });
        }
      }

      if (!response.marker) {
        return tokens;
      }

      marker = response.marker;
      // A marker belongs to the ledger it was read from (see readObjects).
      ledger = response.ledger_index ?? ledger;
    }

    throw new Error(
      'Hanko NFT search stopped at 4000 NFTs; refusing to report a partial collection.',
    );
  } catch (error) {
    if (error instanceof Error && isMissing(error)) {
      return tokens;
    }

    throw error;
  }
};

// Four metadata fetches at once: enough to fill the 50-subrequest budget without bursting the gateway.
const GATEWAY_CONCURRENCY = 4;

/**
 * Finds all self-issued mutable xrpeco per-stamp DynamicNFTs held by `account` on the validated ledger, keyed by
 * donation-box id. An `ipfs://` stamp names its box in the gateway metadata, and counts only when that metadata names
 * this account as the giver; one whose metadata cannot be read, or whose bytes do not match its raw CID, is listed in
 * `unreadable`. Legacy whole-book NFTs under the old taxon are ignored.
 */
export const readHankoStampNfts = async (
  client: RpcClient,
  account: string,
  { gateway, siteHosts }: HankoStampSite,
): Promise<HankoStampBook> => {
  const tokens = await readStampTokens(client, account, siteHosts);
  const keys = await mapLimit(tokens, GATEWAY_CONCURRENCY, async ({ parsed, uri }) =>
    parsed.kind === 'ipfs'
      ? readStampMetadata(hankoStampMetadataUrl(uri, gateway), parsed.cid)
      : { ...parsed, contentVerified: false },
  );
  const book: HankoStampBook = { stamps: new Map(), unreadable: [] };

  for (const [index, { flags, tokenId, uri }] of tokens.entries()) {
    const key = keys[index] ?? null;

    if (key === null) {
      book.unreadable.push({ tokenId, uri });
    } else if (key.address === account && !book.stamps.has(key.boxId)) {
      book.stamps.set(key.boxId, {
        boxId: key.boxId,
        contentVerified: key.contentVerified,
        flags,
        stateTag: key.stateTag,
        tokenId,
        uri,
      });
    }
  }

  return book;
};
