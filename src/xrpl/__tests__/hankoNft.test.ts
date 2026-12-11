import * as v from 'valibot';
import { afterEach, expect, test, vi } from 'vite-plus/test';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import {
  awaitStampUri,
  HANKO_STAMP_TAXON,
  type HankoStampNft,
  type HankoStampState,
  hankoStampMetadata,
  hankoStampStateTag,
  hankoStampUri,
  mintHankoStampTx,
  modifyHankoStampTx,
  readHankoStampNfts,
  stampAction,
} from '../hankoNft.ts';
import { hexUtf8 } from '../hex.ts';

const ACCOUNT = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const BOX_ACCOUNT = testWallet(3).address;
const BOX_ID = '6f1c0c2e-6a4b-4d0e-9a51-3b1f0d2c7e88';
const OTHER_BOX_ID = 'amakusa-meals';
const NFT_ID = '0010000000000000000000000000000000000000000000000000000000000001';

// XLS-46 tfMutable, tfTransferable, legacy whole-book taxon ("ECO" = 0x45434F).
const TF_MUTABLE = 16;
const TF_TRANSFERABLE = 8;
const LEGACY_BOOK_TAXON = 0x45_43_4f;

const emptyBucket = { count: 0, drops: 0n, micro: 0n };

const sampleState: HankoStampState = {
  arrived: { count: 2, drops: 42_500_000n, micro: 15_250_000n },
  held: emptyBucket,
  released: emptyBucket,
  reported: false,
  returned: emptyBucket,
};

test('mints a self-issued, mutable per-stamp NFToken without tfTransferable under a distinct taxon with the box URI', () => {
  expect(HANKO_STAMP_TAXON).not.toBe(LEGACY_BOOK_TAXON);
  expect(HANKO_STAMP_TAXON).not.toBe(0x52_43_50);

  const uri = hankoStampUri('https://xrp.eco/', ACCOUNT, BOX_ID, sampleState);
  const parsed = new URL(uri);

  expect(parsed.origin).toBe('https://xrp.eco');
  expect(parsed.pathname).toBe('/api/hanko-nft');
  expect(parsed.searchParams.get('address')).toBe(ACCOUNT);
  expect(parsed.searchParams.get('box')).toBe(BOX_ID);

  const tx = mintHankoStampTx({ account: ACCOUNT, uri });

  expect(tx).toEqual({
    Account: ACCOUNT,
    Flags: TF_MUTABLE,
    NFTokenTaxon: HANKO_STAMP_TAXON,
    TransactionType: 'NFTokenMint',
    URI: hexUtf8(uri),
  });
  expect(tx.Flags).toBe(TF_MUTABLE);
  expect(Number(tx.Flags) & TF_TRANSFERABLE).toBe(0);
  expect(tx).not.toHaveProperty('Issuer');
  expect(tx).not.toHaveProperty('Destination');
});

test('the stamp URI changes whenever gifts, RLUSD, escrow states, or report verification change', () => {
  const base = hankoStampUri('https://xrp.eco', ACCOUNT, BOX_ID, sampleState);
  const withReport = hankoStampUri('https://xrp.eco', ACCOUNT, BOX_ID, {
    ...sampleState,
    reported: true,
  });
  const withHeld = hankoStampUri('https://xrp.eco', ACCOUNT, BOX_ID, {
    ...sampleState,
    held: { count: 1, drops: 5_000_000n, micro: 0n },
  });
  const withReleased = hankoStampUri('https://xrp.eco', ACCOUNT, BOX_ID, {
    ...sampleState,
    released: { count: 1, drops: 5_000_000n, micro: 0n },
  });
  const withReturned = hankoStampUri('https://xrp.eco', ACCOUNT, BOX_ID, {
    ...sampleState,
    returned: { count: 1, drops: 5_000_000n, micro: 0n },
  });

  expect(new Set([base, withReport, withHeld, withReleased, withReturned]).size).toBe(5);
  expect(modifyHankoStampTx({ account: ACCOUNT, tokenId: NFT_ID, uri: withReport })).toEqual({
    Account: ACCOUNT,
    NFTokenID: NFT_ID,
    TransactionType: 'NFTokenModify',
    URI: hexUtf8(withReport),
  });
});

const sized = (bytes: number) => `https://xrp.eco/${'a'.repeat(bytes - 16)}`;

test('a URI of 256 bytes is kept and one of 257 is refused', () => {
  expect(mintHankoStampTx({ account: ACCOUNT, uri: sized(256) }).URI).toHaveLength(512);
  expect(() => mintHankoStampTx({ account: ACCOUNT, uri: sized(257) })).toThrow(/256 bytes/);
  expect(() => modifyHankoStampTx({ account: ACCOUNT, tokenId: NFT_ID, uri: sized(257) })).toThrow(
    /256 bytes/,
  );
});

test('even extreme multi-currency multi-state stamps fit within the 256-byte URI on the deployed origin', () => {
  const maxBucket = {
    count: 1_000_000,
    drops: 100_000_000_000_000_000n,
    micro: 100_000_000_000_000_000n,
  };
  const uri = hankoStampUri('https://old.example', ACCOUNT, BOX_ID, {
    arrived: maxBucket,
    held: maxBucket,
    released: maxBucket,
    reported: true,
    returned: maxBucket,
  });

  expect(Buffer.byteLength(uri)).toBeLessThanOrEqual(256);
  expect(() => mintHankoStampTx({ account: ACCOUNT, uri })).not.toThrow();
});

const uriString = v.pipe(
  v.string(),
  v.check((value) => URL.canParse(value)),
);

// The XLS-24 art.v0 schema (ipfs://QmNpi8rcXEkohca8iXu7zysKKSJYqCvBJn3xJwga8jXqWU), transcribed.
const artV0 = v.object({
  attributes: v.optional(
    v.array(
      v.object({
        description: v.optional(v.string()),
        trait_type: v.string(),
        value: v.union([v.string(), v.number()]),
      }),
    ),
  ),
  collection: v.optional(v.object({ family: v.optional(v.string()), name: v.string() })),
  description: v.string(),
  image: uriString,
  name: v.string(),
  nftType: v.pipe(v.string(), v.regex(/(^[a-zA-Z]+.v[0-9]+$)/)),
  schema: uriString,
});

const SITE = { gateway: 'https://gateway.example/ipfs/', siteHosts: ['xrp.eco'] };

test('per-stamp metadata follows XLS-24 art.v0 with separate XRP/RLUSD and pledge traits', async () => {
  const metadata = hankoStampMetadata({
    address: ACCOUNT,
    box: { account: BOX_ACCOUNT, id: BOX_ID, kind: 'SONAE', title: '能登 備え募金' },
    origin: 'https://old.example',
    state: {
      arrived: { count: 2, drops: 10_000_000n, micro: 5_500_000n },
      held: { count: 1, drops: 3_000_000n, micro: 0n },
      released: { count: 1, drops: 7_000_000n, micro: 0n },
      reported: true,
      returned: emptyBucket,
    },
  });

  expect(v.safeParse(artV0, await Response.json(metadata).json()).issues).toBeUndefined();
  expect(metadata).toMatchObject({
    collection: { family: 'xrpeco', name: 'xrpeco 御朱印' },
    name: 'xrpeco 御朱印 · 能登 備え募金',
    nftType: 'art.v0',
    schema: 'ipfs://QmNpi8rcXEkohca8iXu7zysKKSJYqCvBJn3xJwga8jXqWU',
  });
  expect(metadata.attributes).toContainEqual({ trait_type: 'Arrived XRP', value: '10' });
  expect(metadata.attributes).toContainEqual({ trait_type: 'Arrived RLUSD', value: '5.5' });
  expect(metadata.attributes).toContainEqual({ trait_type: 'Held XRP', value: '3' });
  expect(metadata.attributes).toContainEqual({ trait_type: 'Released XRP', value: '7' });
  expect(metadata.attributes).toContainEqual({ trait_type: 'Report Verified', value: 'Yes' });
});

// Anyone can recount the stamp from the ledger: whose it is, which box, its state, and the range of history it counted.
test('metadata names the donor, box, state tag, box address and the ledger range it counted', () => {
  const { attributes } = hankoStampMetadata({
    address: ACCOUNT,
    box: { account: BOX_ACCOUNT, id: BOX_ID, kind: 'RELIEF', title: '能登 募金箱' },
    ledger: { giftsDigest: 'ab'.repeat(32), lastLedgerIndex: 12_345 },
    origin: 'https://xrp.eco',
    state: sampleState,
  });

  expect(attributes).toEqual(
    expect.arrayContaining([
      { trait_type: 'Giver', value: ACCOUNT },
      { trait_type: 'Box ID', value: BOX_ID },
      { trait_type: 'State Tag', value: hankoStampStateTag(sampleState) },
      { trait_type: 'Box Address', value: BOX_ACCOUNT },
      { trait_type: 'Last Ledger Index', value: 12_345 },
      { trait_type: 'Gifts SHA-256', value: 'ab'.repeat(32) },
    ]),
  );
});

test('reads only self-issued mutable stamp NFTs under the stamp taxon, ignoring legacy book NFTs and fakes', async () => {
  const uriA = hankoStampUri('https://xrp.eco', ACCOUNT, BOX_ID, sampleState);
  const uriB = hankoStampUri('https://xrp.eco', ACCOUNT, OTHER_BOX_ID, sampleState);

  const { client } = fakeLedger({
    account_nfts: () => ({
      account_nfts: [
        {
          Flags: TF_MUTABLE,
          Issuer: ACCOUNT,
          NFTokenID: '1'.repeat(64),
          NFTokenTaxon: LEGACY_BOOK_TAXON,
          URI: hexUtf8(`https://xrp.eco/api/hanko-nft?address=${ACCOUNT}&b=2&c=3&d=5000000`),
        },
        {
          Flags: TF_TRANSFERABLE,
          Issuer: ACCOUNT,
          NFTokenID: '2'.repeat(64),
          NFTokenTaxon: HANKO_STAMP_TAXON,
          URI: hexUtf8(uriA),
        },
        {
          Flags: TF_MUTABLE | TF_TRANSFERABLE,
          Issuer: testWallet(9).address,
          NFTokenID: '3'.repeat(64),
          NFTokenTaxon: HANKO_STAMP_TAXON,
          URI: hexUtf8(uriA),
        },
        // Valid per-stamp NFTs for two boxes.
        {
          Flags: TF_MUTABLE,
          Issuer: ACCOUNT,
          NFTokenID: NFT_ID,
          NFTokenTaxon: HANKO_STAMP_TAXON,
          URI: hexUtf8(uriA),
        },
        {
          Flags: TF_MUTABLE,
          Issuer: ACCOUNT,
          NFTokenID: '4'.repeat(64),
          NFTokenTaxon: HANKO_STAMP_TAXON,
          URI: hexUtf8(uriB),
        },
      ],
    }),
  });

  const { stamps, unreadable } = await readHankoStampNfts(client, ACCOUNT, SITE);

  expect(unreadable).toEqual([]);
  expect(stamps.size).toBe(2);
  expect(stamps.get(BOX_ID)).toEqual({
    boxId: BOX_ID,
    contentVerified: false,
    flags: TF_MUTABLE,
    stateTag: hankoStampStateTag(sampleState),
    tokenId: NFT_ID,
    uri: uriA,
  });
  expect(stamps.get(OTHER_BOX_ID)).toEqual({
    boxId: OTHER_BOX_ID,
    contentVerified: false,
    flags: TF_MUTABLE,
    stateTag: hankoStampStateTag(sampleState),
    tokenId: '4'.repeat(64),
    uri: uriB,
  });
});

const stampNft = (tokenId: string, uri: string, issuer = ACCOUNT) => ({
  Flags: TF_MUTABLE,
  Issuer: issuer,
  NFTokenID: tokenId,
  NFTokenTaxon: HANKO_STAMP_TAXON,
  URI: hexUtf8(uri),
});

const holding = (...nfts: Array<ReturnType<typeof stampNft>>) =>
  fakeLedger({ account_nfts: () => ({ account_nfts: nfts }) }).client;

// A stamp made on another AUTH_ORIGINS host reads on xrp.eco too.
test('URL stamps count on any AUTH_ORIGINS host and nowhere else', async () => {
  const onOtherHost = hankoStampUri('https://old.example', ACCOUNT, BOX_ID, sampleState);
  const onNewHost = hankoStampUri('https://xrp.eco', ACCOUNT, OTHER_BOX_ID, sampleState);
  const elsewhere = hankoStampUri('https://evil.example', ACCOUNT, 'third-box', sampleState);

  const { stamps } = await readHankoStampNfts(
    holding(
      stampNft('1'.repeat(64), onOtherHost),
      stampNft('2'.repeat(64), onNewHost),
      stampNft('3'.repeat(64), elsewhere),
    ),
    ACCOUNT,
    { gateway: SITE.gateway, siteHosts: ['old.example', 'xrp.eco'] },
  );

  expect([...stamps.keys()].toSorted()).toEqual([BOX_ID, OTHER_BOX_ID].toSorted());
});

const metadataOf = (giver: string, boxId: string, stateTag: string) => ({
  attributes: [
    { trait_type: 'Giver', value: giver },
    { trait_type: 'Box ID', value: boxId },
    { trait_type: 'State Tag', value: stateTag },
  ],
});

const TAG = hankoStampStateTag(sampleState);
const PINNED_JSON = JSON.stringify(metadataOf(ACCOUNT, BOX_ID, TAG));
// CIDv1, raw codec, sha2-256 of PINNED_JSON's bytes (computed once with Python's hashlib and base32).
const CID = 'bafkreif7f6pmwcx4ufma3h6idhf4mkkg5zy5udbwyxg2u7xurqehi3eaua';
// dag-pb CIDs: their digest covers a UnixFS node, not the bytes a gateway answers, so they cannot be checked cheaply.
const OTHER_CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
const DAG_CID = 'bafybeie5gq4jxvzmsym6hjlwxej4rwdoxt7wadqvmmwbqi7r27fclha2va';
const BROKEN_CID = 'bafkreiaxnnnb7qz2focittuqq3ya25q7rcv3bqynnczfzako47346wosmu';

const gatewayServing = (files: Record<string, string>) =>
  vi.stubGlobal(
    'fetch',
    vi.fn<typeof fetch>().mockImplementation(async (input) => {
      const body = files[String(input).replace('https://gateway.example/ipfs/', '')];

      return body === undefined ? new Response('not found', { status: 404 }) : new Response(body);
    }),
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('an ipfs stamp takes its box and state from the gateway metadata, and only when its giver issued it', async () => {
  gatewayServing({
    [CID]: PINNED_JSON,
    [DAG_CID]: JSON.stringify(metadataOf(ACCOUNT, 'third-box', TAG)),
    // Metadata naming another giver: someone else's stamp copied onto this wallet's token.
    [OTHER_CID]: JSON.stringify(metadataOf(testWallet(9).address, OTHER_BOX_ID, TAG)),
  });

  const { stamps, unreadable } = await readHankoStampNfts(
    holding(
      stampNft(NFT_ID, `ipfs://${CID}`),
      stampNft('2'.repeat(64), `ipfs://${OTHER_CID}`),
      stampNft('3'.repeat(64), `ipfs://${BROKEN_CID}`),
      stampNft('4'.repeat(64), `ipfs://${DAG_CID}`),
    ),
    ACCOUNT,
    SITE,
  );

  expect([...stamps.values()]).toEqual([
    {
      boxId: BOX_ID,
      contentVerified: true,
      flags: TF_MUTABLE,
      stateTag: TAG,
      tokenId: NFT_ID,
      uri: `ipfs://${CID}`,
    },
    {
      boxId: 'third-box',
      contentVerified: false,
      flags: TF_MUTABLE,
      stateTag: TAG,
      tokenId: '4'.repeat(64),
      uri: `ipfs://${DAG_CID}`,
    },
  ]);
  expect(unreadable).toEqual([{ tokenId: '3'.repeat(64), uri: `ipfs://${BROKEN_CID}` }]);
});

// A gateway that rewrites the JSON cannot move a stamp to another box or state: the bytes no longer hash to the CID.
test('raw-CID metadata whose bytes do not match the CID is unreadable', async () => {
  gatewayServing({ [CID]: PINNED_JSON.replace(BOX_ID, OTHER_BOX_ID) });

  const { stamps, unreadable } = await readHankoStampNfts(
    holding(stampNft(NFT_ID, `ipfs://${CID}`)),
    ACCOUNT,
    SITE,
  );

  expect(stamps.size).toBe(0);
  expect(unreadable).toEqual([{ tokenId: NFT_ID, uri: `ipfs://${CID}` }]);
});

const collected = (stateTag: string | null): HankoStampNft => ({
  boxId: BOX_ID,
  contentVerified: true,
  flags: TF_MUTABLE,
  stateTag,
  tokenId: NFT_ID,
  uri: `ipfs://${CID}`,
});

test('a collected stamp needs an update only when its state tag differs from the ledger’s', () => {
  const tag = hankoStampStateTag(sampleState);
  const later = hankoStampStateTag({ ...sampleState, reported: true });

  expect(stampAction({ latestStateTag: tag, nft: collected(tag), unreadable: 0 })).toBe('none');
  expect(stampAction({ latestStateTag: later, nft: collected(tag), unreadable: 0 })).toBe('update');
  // An old URL stamp without `s` cannot be shown current.
  expect(stampAction({ latestStateTag: tag, nft: collected(null), unreadable: 0 })).toBe('update');
});

// The unreadable stamp may be this box's: minting another would give the box two.
test('while any stamp cannot be read, no new stamp is offered', () => {
  const tag = hankoStampStateTag(sampleState);

  expect(stampAction({ latestStateTag: tag, nft: null, unreadable: 0 })).toBe('mint');
  expect(stampAction({ latestStateTag: tag, nft: null, unreadable: 1 })).toBe('none');
  expect(stampAction({ latestStateTag: 'x', nft: collected(tag), unreadable: 1 })).toBe('update');
});

test('an account the ledger has never seen has an empty stamp collection', async () => {
  const { client } = fakeLedger({
    account_nfts: () => {
      throw new Error('actNotFound');
    },
  });

  await expect(readHankoStampNfts(client, ACCOUNT, SITE)).resolves.toEqual({
    stamps: new Map(),
    unreadable: [],
  });
});

test('a search that runs out of pages throws instead of returning a partial collection', async () => {
  const { client } = fakeLedger({
    account_nfts: () => ({ account_nfts: [], ledger_index: 5, marker: 'more' }),
  });

  await expect(readHankoStampNfts(client, ACCOUNT, SITE)).rejects.toThrow('4000');
});

test('after a stamp update, the book waits until the ledger lists the URI it wrote, so it never re-reads the old one', async () => {
  const written = 'ipfs://bafkreinew';
  let reads = 0;
  const { client } = fakeLedger({
    account_nfts: () => {
      reads += 1;

      return {
        account_nfts: [
          {
            Flags: TF_MUTABLE,
            NFTokenID: NFT_ID,
            NFTokenTaxon: HANKO_STAMP_TAXON,
            URI: hexUtf8(reads < 3 ? 'ipfs://bafkreiold' : written),
          },
        ],
      };
    },
  });

  await awaitStampUri(
    client,
    { account: ACCOUNT, tokenId: NFT_ID, uri: written },
    { lookEveryMs: 1 },
  );

  expect(reads).toBe(3);
});

test('a ledger that never lists the written URI holds the book back only until the wait runs out', async () => {
  vi.useFakeTimers();
  const { calls, client } = fakeLedger({ account_nfts: () => ({ account_nfts: [] }) });
  let done = false;

  const waiting = awaitStampUri(
    client,
    { account: ACCOUNT, tokenId: null, uri: 'ipfs://bafkreinew' },
    { lookEveryMs: 1000, waitMs: 5000 },
  ).then(() => {
    done = true;
  });

  await vi.advanceTimersByTimeAsync(4999);
  expect(done).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  await waiting;

  // One look at the start, then one a second until the 5 s run out.
  expect(calls).toHaveLength(6);
});
