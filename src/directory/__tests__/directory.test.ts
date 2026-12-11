import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import {
  CURATED,
  curatedEntry,
  DIRECT_GIVE,
  directPayment,
  listedRefusal,
  paymentUri,
  xamanLink,
} from '../curated.ts';
import {
  arrangeCampaigns,
  readVerifiedShops,
  summarizeBoxes,
  type DirectoryCampaign,
} from '../directory.ts';

const [oldBox, sonaeBox, newBox, shop, pendingShop, survivor, otherIssuer, shop2] = [
  1, 2, 3, 4, 5, 6, 7, 8,
].map((seed) => testWallet(seed).address);

const campaigns: Array<DirectoryCampaign> = [
  {
    account: oldBox,
    createdAt: Date.parse('2026-01-02T09:00:00Z'),
    id: 'old',
    kind: 'RELIEF',
    prefecture: null,
    title: '能登 炊き出し',
  },
  {
    account: sonaeBox,
    createdAt: Date.parse('2026-06-01T09:00:00Z'),
    id: 'sonae',
    kind: 'SONAE',
    prefecture: '熊本県',
    title: 'Kumamoto fund',
  },
  {
    account: newBox,
    createdAt: Date.parse('2026-11-20T09:00:00Z'),
    id: 'new',
    kind: 'RELIEF',
    prefecture: '石川県',
    title: '輪島 支援',
  },
];

const all = { kind: 'ALL', prefecture: '', query: '', sort: 'newest' } as const;
const ids = (list: ReadonlyArray<DirectoryCampaign>) => list.map(({ id }) => id);

test('the summary adds only boxes with indexed totals, and counts every box', () => {
  const stats = new Map([
    ['old', { count: 3, received: 5_000_000n }],
    ['new', { count: 2, received: 1_500_000n }],
  ]);

  expect(summarizeBoxes(campaigns, stats)).toEqual({ boxes: 3, gifts: 5, received: 6_500_000n });
  expect(summarizeBoxes([], stats)).toEqual({ boxes: 0, gifts: 0, received: 0n });
});

test('newest first by default', () => {
  expect(ids(arrangeCampaigns(campaigns, new Map(), all))).toEqual(['new', 'sonae', 'old']);
});

test('filters by kind, prefecture and case-insensitive text over title, account and prefecture', () => {
  expect(ids(arrangeCampaigns(campaigns, new Map(), { ...all, kind: 'SONAE' }))).toEqual(['sonae']);
  expect(ids(arrangeCampaigns(campaigns, new Map(), { ...all, prefecture: '石川県' }))).toEqual([
    'new',
  ]);
  expect(ids(arrangeCampaigns(campaigns, new Map(), { ...all, query: 'KUMAMOTO' }))).toEqual([
    'sonae',
  ]);
  expect(
    ids(arrangeCampaigns(campaigns, new Map(), { ...all, query: ` ${oldBox.toLowerCase()} ` })),
  ).toEqual(['old']);
  expect(ids(arrangeCampaigns(campaigns, new Map(), { ...all, query: '熊本' }))).toEqual(['sonae']);
});

test('most received sorts by drops, unread boxes last, ties newest first', () => {
  const stats = new Map([
    ['old', { count: 1, received: 5_000_000n }],
    ['sonae', { count: 3, received: 5_000_000n }],
  ]);

  expect(ids(arrangeCampaigns(campaigns, stats, { ...all, sort: 'received' }))).toEqual([
    'sonae',
    'old',
    'new',
  ]);
});

test('a box read as empty still sorts above one not read yet', () => {
  const stats = new Map([
    ['old', { count: 0, received: 0n }],
    ['sonae', { count: 1, received: 2_500_000n }],
  ]);

  expect(ids(arrangeCampaigns(campaigns, stats, { ...all, sort: 'received' }))).toEqual([
    'sonae',
    'old',
    'new',
  ]);
});

const ACCEPTED = 0x00_01_00_00;

// 2026-01-01T00:00:00Z in seconds since the Ripple epoch (2000-01-01).
const LAPSED = 820_540_800;

const credential = (
  issuer: string,
  subject: string,
  type: string,
  flags: number,
  more: { Expiration?: number } = {},
) => ({
  CredentialType: hexUtf8(type),
  Flags: flags,
  Issuer: issuer,
  LedgerEntryType: 'Credential',
  Subject: subject,
  ...more,
});

test('verified shops: accepted, unexpired ECO_SHOP credentials issued by the campaign account only', async () => {
  const objects = new Map([
    [
      newBox,
      [
        credential(newBox, shop, 'ECO_SHOP', ACCEPTED),
        credential(newBox, pendingShop, 'ECO_SHOP', 0),
        credential(newBox, survivor, 'ECO_RISAI', ACCEPTED),
        credential(newBox, shop2, 'ECO_SHOP', ACCEPTED, { Expiration: LAPSED }),
        // A credential another issuer gave this account shows up in its objects too.
        credential(otherIssuer, newBox, 'ECO_SHOP', ACCEPTED),
      ],
    ],
    [sonaeBox, [credential(sonaeBox, shop2, 'ECO_SHOP', ACCEPTED)]],
  ]);

  const { client } = fakeLedger({
    account_objects: ({ account = '' }) => {
      if (account === oldBox) {
        throw new Error('actNotFound');
      }

      return { account_objects: objects.get(account) ?? [] };
    },
  });

  expect(await readVerifiedShops(client, campaigns)).toEqual([
    { campaignId: 'new', issuer: newBox, issuerTitle: '輪島 支援', subject: shop },
    { campaignId: 'sonae', issuer: sonaeBox, issuerTitle: 'Kumamoto fund', subject: shop2 },
  ]);
});

test('every curated entry has its fields, an https source and a check date', () => {
  for (const entry of CURATED) {
    expect(v.safeParse(curatedEntry, entry).issues, entry.name).toBeUndefined();
  }
});

test('the schema rejects a plain http source', () => {
  expect(v.safeParse(curatedEntry, { ...CURATED[0], source: 'http://example.org' }).success).toBe(
    false,
  );
});

test('no entry is listed twice', () => {
  const names = CURATED.map(({ name }) => name.toLowerCase());
  const sources = CURATED.map(({ source }) => source);

  expect(new Set(names).size).toBe(names.length);
  expect(new Set(sources).size).toBe(sources.length);
});

test('Japan comes first', () => {
  const firstAbroad = CURATED.findIndex(({ country }) => country !== 'JP');
  const abroad = firstAbroad === -1 ? [] : CURATED.slice(firstAbroad);

  expect(abroad.some(({ country }) => country === 'JP')).toBe(false);
});

const ARCHIVE_ADDRESS = 'rw2ciyaNshpHe7bCHo4bRWq6pqqynnWKQg';
const ARCHIVE_TAG = 2_062_577_769;
const archive = DIRECT_GIVE.find(({ name }) => name === 'Internet Archive')!.xrp;

test('the three direct destinations are listed, and only the Archive asks for a tag', () => {
  expect(
    DIRECT_GIVE.map(({ name, xrp }) => [name, xrp.address, xrp.tag]).sort(([a], [b]) =>
      String(a).localeCompare(String(b)),
    ),
  ).toEqual([
    ['Internet Archive', ARCHIVE_ADDRESS, ARCHIVE_TAG],
    ['tequ', 'rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM', undefined],
    ['Wietse Wind', 'rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ', undefined],
  ]);
});

test('the Archive URI, Xaman link and payment always carry its tag', () => {
  expect(paymentUri(archive)).toBe(`xrpl:${ARCHIVE_ADDRESS}?dt=${ARCHIVE_TAG}`);
  expect(new URL(xamanLink(archive)).searchParams.get('dt')).toBe(String(ARCHIVE_TAG));
  expect(new URL(xamanLink(archive)).searchParams.get('network')).toBe('XRPL');
  const payment = directPayment({
    account: testWallet(1).address,
    drops: 5_000_000n,
    xrp: archive,
  });

  expect(payment).toMatchObject({
    Account: testWallet(1).address,
    Amount: '5000000',
    Destination: ARCHIVE_ADDRESS,
    DestinationTag: ARCHIVE_TAG,
    TransactionType: 'Payment',
  });
  // The recipient sees where the gift was made from.
  expect(payment.Memos).toEqual([
    { Memo: expect.objectContaining({ MemoData: hexUtf8('Sent with the xrpeco app') }) },
  ]);
});

test('an untagged account gets a plain URI and a payment without a tag', () => {
  const wietse = DIRECT_GIVE.find(({ name }) => name === 'Wietse Wind')!.xrp;

  expect(paymentUri(wietse)).toBe('xrpl:rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ');
  expect(
    directPayment({ account: testWallet(1).address, drops: 1n, xrp: wietse }),
  ).not.toHaveProperty('DestinationTag');
});

test('a destination that requires a tag but has none is refused everywhere', () => {
  const untagged = { ...archive, tag: undefined };

  expect(() => paymentUri(untagged)).toThrow('The tag is required.');
  expect(() => xamanLink(untagged)).toThrow('The tag is required.');
  expect(() => directPayment({ account: testWallet(1).address, drops: 1n, xrp: untagged })).toThrow(
    'The tag is required.',
  );
  expect(
    v.safeParse(curatedEntry, {
      ...DIRECT_GIVE.find(({ name }) => name === 'Internet Archive'),
      xrp: untagged,
    }).success,
  ).toBe(false);
});

test('the pay page refuses the Archive without its exact tag, and every listed account on the test network', () => {
  expect(listedRefusal(ARCHIVE_ADDRESS, null, true)).toBe('needs_tag');
  expect(listedRefusal(ARCHIVE_ADDRESS, 1, true)).toBe('needs_tag');
  expect(listedRefusal(ARCHIVE_ADDRESS, ARCHIVE_TAG, true)).toBeNull();
  expect(listedRefusal('rwietsevLFg8XSmG3bEZzFein1g8RBqWDZ', null, true)).toBeNull();
  expect(listedRefusal(ARCHIVE_ADDRESS, ARCHIVE_TAG, false)).toBe('testnet');
  expect(listedRefusal('rQQQrUdN1cLdNmxH4dHfKgmX5P4kf3ZrM', null, false)).toBe('testnet');
  expect(listedRefusal(testWallet(1).address, null, false)).toBeNull();
});
