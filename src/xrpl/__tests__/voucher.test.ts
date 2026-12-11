import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { encodeAccountId } from 'xrp-dev/address';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import {
  decode,
  encode,
  encodeForSigning,
  hashTransaction,
  type TxJson,
  verifyTransaction,
} from 'xrp-dev/codec';
import { bytesToHex, ed25519 } from 'xrp-dev/crypto';
import { fakeLedger, type Json } from '../../test/fakes.ts';
import { CREDENTIALS } from '../credential.ts';
import { fromHex } from '../hex.ts';
import { keypairFromEntropy, signBatchSigner, signTransaction } from '../keys.ts';
import type { AccountTxEntry } from '../ledger.ts';
import { readMemo } from '../meaning.ts';
import { rippleTime } from '../rippleTime.ts';
import {
  allowHolderTx,
  approveRedemption,
  boxFundedIssuers,
  campaignLink,
  campaignVoucher,
  canPayReturn,
  clawbackVoucherTx,
  endedHolders,
  expiredClawbacks,
  expiredReturnTxs,
  fundVoucherIssuerTx,
  isBoxVoucher,
  isRedemptionCurrent,
  issuanceId,
  issueVoucherTx,
  payableShare,
  programVoucher,
  readBoxVouchers,
  readCanHold,
  readRedemptionLanded,
  readRedemptionRequest,
  redemptionOutcome,
  readVoucherFundings,
  readVoucherHolders,
  readVoucherTerms,
  redeemMemo,
  redemptionBatchTx,
  returnedToPool,
  returnedVouchers,
  sendVoucherTx,
  unauthorizeVoucherTx,
  voucherFundingTransfers,
  voucherProgramLink,
  voucherProgramMetadata,
  voucherTerms,
  withdrawHolderTx,
} from '../voucher.ts';
import { voucherMetadata } from './voucherMetadata.ts';

const ISSUER = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const HOLDER = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const MPT_ID = issuanceId(1, ISSUER);

test('voucher metadata carries the XLS-89 fields a wallet shows', () => {
  const title = '能登半島地震 避難所支援 '.repeat(4).slice(0, 60);
  const metadata = voucherMetadata({ link: campaignLink('xrp.eco', 'c1'), title });
  const json = JSON.parse(new TextDecoder().decode(fromHex(metadata)));

  expect(json).toMatchObject({
    ac: 'other',
    i: 'xrp.eco/icon.svg',
    in: title,
    n: `${title} 商品券`,
    t: 'ECO',
    us: [{ c: 'website', u: 'xrp.eco/c/c1' }],
  });
});

// Codec round trips of these builders live in transactions.test.ts.
test('voucher transfers and clawbacks refuse a non-positive count', () => {
  expect(() => sendVoucherTx({ count: 0n, from: ISSUER, id: MPT_ID, to: HOLDER })).toThrow(
    /positive/,
  );
  expect(() =>
    clawbackVoucherTx({ count: 0n, holder: HOLDER, id: MPT_ID, issuer: ISSUER }),
  ).toThrow(/positive/);
});

test('the holder’s own unauthorize, the issuer’s withdrawal and a clawback each name the holder', () => {
  expect(unauthorizeVoucherTx(HOLDER, MPT_ID)).toEqual({
    Account: HOLDER,
    Flags: 1,
    MPTokenIssuanceID: MPT_ID,
    TransactionType: 'MPTokenAuthorize',
  });
  expect(withdrawHolderTx({ holder: HOLDER, id: MPT_ID, issuer: ISSUER })).toEqual({
    Account: ISSUER,
    Flags: 1,
    Holder: HOLDER,
    MPTokenIssuanceID: MPT_ID,
    TransactionType: 'MPTokenAuthorize',
  });
  expect(clawbackVoucherTx({ count: 2n, holder: HOLDER, id: MPT_ID, issuer: ISSUER })).toEqual({
    Account: ISSUER,
    Amount: { mpt_issuance_id: MPT_ID, value: '2' },
    Holder: HOLDER,
    TransactionType: 'Clawback',
  });
});

test('paying a shop back names the returned voucher in a payout memo that can be read from the ledger copy', () => {
  const tx = { Memos: [redeemMemo('ab'.repeat(32))] };

  expect(readMemo(tx, 'payout', v.object({ voucher: v.string() }))).toEqual({
    voucher: 'AB'.repeat(32),
  });
});

const SHOP = encodeAccountId(new Uint8Array(20).fill(7));
const NEIGHBOR = encodeAccountId(new Uint8Array(20).fill(8));

const SHOP_CREDENTIAL = { accepted: true, expired: false };

test('a returned voucher is paid out only to a sender holding the box’s accepted, unexpired ECO_SHOP', () => {
  const row = { count: 3n, from: SHOP, hash: 'AB'.repeat(32), redeemed: false };

  expect(canPayReturn(row, SHOP_CREDENTIAL)).toBe(true);
  expect(canPayReturn(row, null)).toBe(false);
  expect(canPayReturn(row, { accepted: false, expired: false })).toBe(false);
  expect(canPayReturn(row, { accepted: true, expired: true })).toBe(false);
  expect(canPayReturn({ ...row, redeemed: true }, SHOP_CREDENTIAL)).toBe(false);
});

// Ripple epoch seconds, as the ledger dates transactions: 2026-12-31 23:59:59 JST.
const EXPIRES = rippleTime(new Date('2026-12-31T23:59:59+09:00'));
const BEFORE = new Date('2026-12-31T23:00:00+09:00');
const AFTER = new Date('2027-01-01T00:00:00+09:00');

// A settled account_tx entry; a Payment delivers exactly its Amount.
const settled = (tx: NonNullable<AccountTxEntry['tx_json']>): AccountTxEntry => ({
  hash: `${String(tx.TransactionType).length}${tx.Destination ?? tx.Holder}`.padEnd(64, 'A'),
  meta: {
    TransactionResult: 'tesSUCCESS',
    ...(tx.TransactionType === 'Payment' && { delivered_amount: tx.Amount }),
  },
  tx_json: tx,
  validated: true,
});

type HoldersRequest = { ledger_index?: number | string; limit?: number; marker?: unknown };

// Clio's mpt_holders pages, answered in order; `asked` keeps each request.
const holdersLedger = (pages: ReadonlyArray<object>) => {
  const asked: Array<HoldersRequest & { method: string }> = [];
  const client: RpcClient = {
    async request<T>(method: string, params: HoldersRequest = {}): Promise<T> {
      asked.push({ method, ...params });

      // SAFETY: each page is the mpt_holders reply readVoucherHolders reads.
      return pages[asked.length - 1] as T;
    },
  };

  return { asked, client };
};

// fakeLedger answers JSON; an account_tx entry is plain JSON data that its type describes more loosely.
// eslint-disable-next-line unicorn/prefer-structured-clone -- the round trip through text is what makes it Json
const asJson = (entry: AccountTxEntry): Json => JSON.parse(JSON.stringify(entry));

type ClawbackNode =
  | {
      ModifiedNode: {
        FinalFields: { Account: string; MPTAmount?: string; MPTokenIssuanceID: string };
        LedgerEntryType: 'MPToken';
        PreviousFields?: { MPTAmount?: string };
      };
    }
  | {
      DeletedNode: {
        FinalFields: { Account: string; MPTAmount?: string; MPTokenIssuanceID: string };
        LedgerEntryType: 'MPToken';
      };
    };

const clawback = (
  holder: string,
  value: string,
  date: number,
  node: ClawbackNode = {
    ModifiedNode: {
      FinalFields: { Account: holder, MPTokenIssuanceID: MPT_ID },
      LedgerEntryType: 'MPToken',
      PreviousFields: { MPTAmount: value },
    },
  },
): AccountTxEntry => ({
  ...settled({
    Account: ISSUER,
    Amount: { mpt_issuance_id: MPT_ID, value },
    date,
    Holder: holder,
    TransactionType: 'Clawback',
  }),
  meta: {
    AffectedNodes: [node],
    TransactionResult: 'tesSUCCESS',
  },
});

test('the expiry rides in the XLS-89 metadata as Ripple epoch seconds and reads back with the name', () => {
  const metadata = voucherMetadata({
    expiresAtRipple: EXPIRES,
    link: 'xrp.eco/c/c1',
    title: '輪島',
  });

  expect(voucherTerms(metadata)).toEqual({
    box: null,
    expiresAtRipple: EXPIRES,
    faceDrops: null,
    name: '輪島 商品券',
  });
  expect(voucherTerms(voucherMetadata({ link: 'xrp.eco/c/c1', title: '輪島' }))).toEqual({
    box: null,
    expiresAtRipple: null,
    faceDrops: null,
    name: '輪島 商品券',
  });
});

test('an issuance’s holders come from every mpt_holders page, read on one ledger', async () => {
  const { asked, client } = holdersLedger([
    {
      ledger_index: 900,
      marker: 'next',
      mptokens: [{ account: HOLDER, flags: 2, mpt_amount: '3', mptoken_index: 'A'.repeat(64) }],
    },
    // NEIGHBOR got its vouchers from HOLDER, never from the issuer; a spent MPToken has no mpt_amount.
    {
      ledger_index: 900,
      mptokens: [
        { account: NEIGHBOR, flags: 2, mpt_amount: '2', mptoken_index: 'B'.repeat(64) },
        { account: SHOP, flags: 0, mptoken_index: 'C'.repeat(64) },
      ],
    },
  ]);

  expect(await readVoucherHolders(client, MPT_ID)).toEqual([
    { allowed: true, count: 3n, holder: HOLDER },
    { allowed: true, count: 2n, holder: NEIGHBOR },
    { allowed: false, count: 0n, holder: SHOP },
  ]);
  expect(asked).toEqual([
    { ledger_index: 'validated', limit: 100, method: 'mpt_holders', mpt_issuance_id: MPT_ID },
    {
      ledger_index: 900,
      limit: 100,
      marker: 'next',
      method: 'mpt_holders',
      mpt_issuance_id: MPT_ID,
    },
  ]);
});

test('after expiry every unspent balance but a registered shop’s is taken back, to the exact count; before it, nothing', () => {
  const holders = [
    { count: 420n, holder: HOLDER },
    { count: 0n, holder: NEIGHBOR },
    { count: 30n, holder: SHOP },
  ];
  const shops = [SHOP];

  expect(expiredClawbacks({ expiresAtRipple: EXPIRES, holders, now: BEFORE, shops })).toEqual([]);
  expect(expiredClawbacks({ expiresAtRipple: null, holders, now: AFTER, shops })).toEqual([]);
  expect(expiredClawbacks({ expiresAtRipple: EXPIRES, holders, now: AFTER, shops })).toEqual([
    { count: 420n, holder: HOLDER },
  ]);
});

test('a holder sees what went back to the pool at expiry, not what was taken back for misuse before it', () => {
  const entries = [
    clawback(HOLDER, '10', EXPIRES - 86_400),
    clawback(HOLDER, '420', EXPIRES + 60),
    clawback(SHOP, '5', EXPIRES + 60),
  ];

  expect(
    returnedToPool({
      entries,
      expiresAtRipple: EXPIRES,
      holder: HOLDER,
      id: MPT_ID,
      issuer: ISSUER,
    }),
  ).toBe(420n);
  expect(
    returnedToPool({ entries, expiresAtRipple: null, holder: HOLDER, id: MPT_ID, issuer: ISSUER }),
  ).toBe(0n);
});

test('returnedToPool counts what meta.AffectedNodes actually clawed back, not tx.Amount', () => {
  const entries = [
    // tx.Amount requested 420, but the holder only had 300 left (FinalFields.MPTAmount omitted when 0).
    clawback(HOLDER, '420', EXPIRES + 60, {
      ModifiedNode: {
        FinalFields: { Account: HOLDER, MPTokenIssuanceID: MPT_ID },
        LedgerEntryType: 'MPToken',
        PreviousFields: { MPTAmount: '300' },
      },
    }),
    clawback(HOLDER, '300', EXPIRES + 120, {
      ModifiedNode: {
        FinalFields: { Account: HOLDER, MPTAmount: '200', MPTokenIssuanceID: MPT_ID },
        LedgerEntryType: 'MPToken',
        PreviousFields: { MPTAmount: '500' },
      },
    }),
    // Deleted MPToken node: FinalFields.MPTAmount was the balance taken on deletion.
    clawback(HOLDER, '200', EXPIRES + 180, {
      DeletedNode: {
        FinalFields: { Account: HOLDER, MPTAmount: '150', MPTokenIssuanceID: MPT_ID },
        LedgerEntryType: 'MPToken',
      },
    }),
  ];

  expect(
    returnedToPool({
      entries,
      expiresAtRipple: EXPIRES,
      holder: HOLDER,
      id: MPT_ID,
      issuer: ISSUER,
    }),
  ).toBe(750n);
});

const issuanceOf = (sequence: number, link: string) => ({
  LedgerEntryType: 'MPTokenIssuance',
  MPTokenMetadata: voucherMetadata({ link, title: 'Box' }),
  Sequence: sequence,
});

test('a box’s voucher is the issuance on its own account that links back to the box, whichever host issued it', () => {
  const issuances = [
    issuanceOf(7, campaignLink('localhost:5173', 'other-box')),
    issuanceOf(9, campaignLink('old.example', 'c1')),
    { LedgerEntryType: 'MPTokenIssuance', Sequence: 12 },
  ];

  expect(campaignVoucher(issuances, ISSUER, 'c1')).toBe(issuanceId(9, ISSUER));
  expect(campaignVoucher(issuances, ISSUER, 'other-box')).toBe(issuanceId(7, ISSUER));
});

test('a box with no voucher of its own has none, and a second issue replaces the first', () => {
  const link = campaignLink('xrp.eco', 'c1');

  expect(campaignVoucher([issuanceOf(3, campaignLink('xrp.eco', 'c10'))], ISSUER, 'c1')).toBeNull();
  expect(campaignVoucher([issuanceOf(3, link), issuanceOf(8, link)], ISSUER, 'c1')).toBe(
    issuanceId(8, ISSUER),
  );
});

test('standalone voucher program metadata and discovery work independently of donation boxes', () => {
  const link = voucherProgramLink('old.example', ISSUER);
  const metadata = voucherProgramMetadata({
    box: 'amakusa-meals',
    expiresAtRipple: EXPIRES,
    faceDrops: 1_000_000n,
    link,
    title: '商店街食事券',
  });
  const issuances = [
    { LedgerEntryType: 'MPTokenIssuance', MPTokenMetadata: metadata, Sequence: 15 },
    issuanceOf(20, campaignLink('old.example', 'c1')),
  ];

  expect(programVoucher(issuances, ISSUER)).toBe(issuanceId(15, ISSUER));
  expect(voucherTerms(metadata)).toMatchObject({
    expiresAtRipple: EXPIRES,
    name: '商店街食事券 商品券',
  });
});

test('fundVoucherIssuerTx enforces separate accounts and records a traceable voucher-fund memo', () => {
  expect(() =>
    fundVoucherIssuerTx({
      boxAccount: ISSUER,
      campaignId: 'amakusa-meals',
      drops: 10_000_000n,
      voucherIssuer: ISSUER,
    }),
  ).toThrow(/separate XRPL account/);

  const tx = fundVoucherIssuerTx({
    boxAccount: HOLDER,
    campaignId: 'amakusa-meals',
    drops: 10_000_000n,
    note: 'Pool #1',
    voucherIssuer: ISSUER,
  });

  expect(tx).toMatchObject({
    Account: HOLDER,
    Amount: '10000000',
    Destination: ISSUER,
    TransactionType: 'Payment',
  });

  const entries: Array<AccountTxEntry> = [
    {
      hash: 'A'.repeat(64),
      meta: { delivered_amount: '10000000', TransactionResult: 'tesSUCCESS' },
      tx_json: tx,
      validated: true,
    },
  ];

  expect(voucherFundingTransfers(ISSUER, entries)).toEqual([
    {
      campaignId: 'amakusa-meals',
      drops: 10_000_000n,
      from: HOLDER,
      hash: 'A'.repeat(64),
      note: 'Pool #1',
    },
  ]);
});

test('voucher-fund rows report the paying account as sender, not the box the memo names', () => {
  const tx = {
    ...fundVoucherIssuerTx({
      boxAccount: HOLDER,
      campaignId: 'amakusa-meals',
      drops: 10_000_000n,
      voucherIssuer: ISSUER,
    }),
    Account: SHOP,
  };
  const entries: Array<AccountTxEntry> = [
    {
      hash: 'B'.repeat(64),
      meta: { delivered_amount: '10000000', TransactionResult: 'tesSUCCESS' },
      tx_json: tx,
      validated: true,
    },
  ];

  expect(voucherFundingTransfers(ISSUER, entries)).toEqual([
    {
      campaignId: 'amakusa-meals',
      drops: 10_000_000n,
      from: SHOP,
      hash: 'B'.repeat(64),
      note: null,
    },
  ]);
});

const programMetadata = (faceDrops: bigint, box = 'c1') =>
  voucherProgramMetadata({
    box,
    expiresAtRipple: EXPIRES,
    faceDrops,
    link: voucherProgramLink('xrp.eco', ISSUER),
    title: '輪島 食事券',
  });

type CredentialFields = {
  CredentialType: string;
  Issuer: string;
  Subject: string;
  accepted: boolean;
  expired: boolean;
};

const credential = (type: string, extra: Partial<CredentialFields> = {}): CredentialFields => ({
  CredentialType: type,
  Issuer: ISSUER,
  Subject: HOLDER,
  accepted: true,
  expired: false,
  ...extra,
});

test('new vouchers need the issuer’s allowance, given only to holders of its accepted ECO_UKETORI or ECO_SHOP', () => {
  expect(
    issueVoucherTx({
      count: 100n,
      fundingDrops: 100_000_000n,
      issuer: ISSUER,
      metadata: programMetadata(1_000_000n),
    }),
  ).toMatchObject({ Flags: 0x66, TransactionType: 'MPTokenIssuanceCreate' });

  const allowed = { Account: ISSUER, Holder: HOLDER, MPTokenIssuanceID: MPT_ID };

  for (const type of [CREDENTIALS.UKETORI, CREDENTIALS.SHOP]) {
    expect(
      allowHolderTx({
        credentials: [credential(type)],
        holder: HOLDER,
        id: MPT_ID,
        issuer: ISSUER,
      }),
    ).toEqual({ ...allowed, TransactionType: 'MPTokenAuthorize' });
  }

  for (const credentials of [
    [],
    [credential(CREDENTIALS.UKETORI, { accepted: false })],
    [credential(CREDENTIALS.SHOP, { expired: true })],
    [credential(CREDENTIALS.UKETORI, { Issuer: SHOP })],
    [credential(CREDENTIALS.UKETORI, { Subject: SHOP })],
    [credential(CREDENTIALS.RISAI)],
  ]) {
    expect(() =>
      allowHolderTx({ credentials, holder: HOLDER, id: MPT_ID, issuer: ISSUER }),
    ).toThrow(/ECO_UKETORI or ECO_SHOP/);
  }
});

test('a new issuance states its face value, box and expiry, caps supply at the planned count, and needs count × face in XRP', () => {
  const metadata = programMetadata(2_500_000n);

  expect(JSON.parse(new TextDecoder().decode(fromHex(metadata))).ai).toEqual({
    box: 'c1',
    expires: EXPIRES,
    face: { currency: 'XRP', value: '2.5' },
  });
  expect(voucherTerms(metadata)).toEqual({
    box: 'c1',
    expiresAtRipple: EXPIRES,
    faceDrops: 2_500_000n,
    name: '輪島 食事券 商品券',
  });

  expect(
    issueVoucherTx({ count: 40n, fundingDrops: 100_000_000n, issuer: ISSUER, metadata }),
  ).toMatchObject({ MaximumAmount: '40' });
  expect(() =>
    issueVoucherTx({ count: 40n, fundingDrops: 99_999_999n, issuer: ISSUER, metadata }),
  ).toThrow(/count × face/);
  expect(() =>
    issueVoucherTx({ count: 0n, fundingDrops: 100_000_000n, issuer: ISSUER, metadata }),
  ).toThrow(/positive/);
  expect(() =>
    issueVoucherTx({
      count: 1n,
      fundingDrops: 100_000_000n,
      issuer: ISSUER,
      metadata: voucherMetadata({ link: 'xrp.eco/c/c1', title: '輪島' }),
    }),
  ).toThrow(/face value/);
});

const shopKey = keypairFromEntropy(new Uint8Array(16).fill(21), 'ed25519');
const issuerKey = keypairFromEntropy(new Uint8Array(16).fill(22), 'ed25519');
const FACE = 2_500_000n;
const PROGRAM_ID = issuanceId(3, issuerKey.address);

const request = (edit: (tx: TxJson) => void = () => {}) => {
  const tx = redemptionBatchTx({
    baseFee: 10n,
    count: 3n,
    faceDrops: FACE,
    id: PROGRAM_ID,
    issuer: issuerKey.address,
    issuerSequence: 40,
    lastLedgerSequence: 1000,
    shop: shopKey.address,
    shopSequence: 7,
  });

  edit(tx);

  return signTransaction(shopKey, tx).tx_blob;
};

const terms = { faceDrops: FACE, id: PROGRAM_ID, issuer: issuerKey.address };

const rawOf = (tx: TxJson) => tx.RawTransactions as Array<{ RawTransaction: TxJson }>;
const inner = (tx: TxJson, index: number) => rawOf(tx)[index]!.RawTransaction;

type Delivered = Exclude<AccountTxEntry['meta'], string | undefined>['delivered_amount'];

// On the ledger each inner is its own transaction, delivering exactly its Amount.
const landed = (tx: TxJson): AccountTxEntry => ({
  hash: hashTransaction(encode(tx)),
  meta: {
    TransactionResult: 'tesSUCCESS',
    delivered_amount: tx.Amount as Delivered,
  },
  tx_json: tx,
  validated: true,
});

test('a redemption is one ALL_OR_NOTHING Batch the shop signs: vouchers back to the issuer and count × face XRP to the shop', () => {
  const blob = request();
  const returned = inner(decode(blob), 0);
  const payout = inner(decode(blob), 1);

  expect(decode(blob)).toMatchObject({
    Account: shopKey.address,
    // Two inners, two base fees for the Batch, one for the issuer's BatchSigner.
    Fee: '50',
    Flags: 0x00_01_00_00,
    Sequence: 7,
    TransactionType: 'Batch',
  });
  expect(returned).toMatchObject({
    Account: shopKey.address,
    Amount: { mpt_issuance_id: PROGRAM_ID, value: '3' },
    Destination: issuerKey.address,
    Fee: '0',
    Sequence: 8,
  });
  expect(payout).toMatchObject({
    Account: issuerKey.address,
    Amount: '7500000',
    Destination: shopKey.address,
    Fee: '0',
    Sequence: 40,
  });
  expect(readMemo(payout, 'payout', v.object({ voucher: v.string() }))).toEqual({
    voucher: hashTransaction(encode(returned)),
  });

  expect(readRedemptionRequest(blob, terms)).toEqual({
    count: 3n,
    drops: 7_500_000n,
    issuerSequence: 40,
    lastLedgerSequence: 1000,
    shop: shopKey.address,
    shopSequence: 7,
  });

  const approved = decode(approveRedemption(blob, signBatchSigner(issuerKey, decode(blob))));

  expect(approved.BatchSigners).toEqual([
    { BatchSigner: expect.objectContaining({ Account: issuerKey.address }) },
  ]);
  // BatchSigners is outside what the shop signed, so adding it leaves the shop's signature valid.
  expect(verifyTransaction(encode(approved))).toBe(true);

  // The payout names the returned vouchers, so the issuer's list reads them as paid.
  expect(
    returnedVouchers(issuerKey.address, PROGRAM_ID, [landed(returned), landed(payout)]),
  ).toEqual([{ count: 3n, from: shopKey.address, hash: landed(returned).hash, redeemed: true }]);
});

test.each<[string, (tx: TxJson) => void]>([
  ['pays less than count × face', (tx) => (inner(tx, 1).Amount = '7499999')],
  [
    'returns another issuance',
    (tx) => ((inner(tx, 0).Amount as { mpt_issuance_id: string }).mpt_issuance_id = MPT_ID),
  ],
  ['lets either leg land alone', (tx) => (tx.Flags = 0x00_08_00_00)],
  ['pays out with no memo naming the returned vouchers', (tx) => delete inner(tx, 1).Memos],
  ['pays someone other than the shop', (tx) => (inner(tx, 1).Destination = HOLDER)],
  [
    'carries a third transaction',
    (tx) => rawOf(tx).push({ RawTransaction: { ...inner(tx, 1), Sequence: 41 } }),
  ],
])('the issuer refuses a redemption request that %s', (_case, edit) => {
  expect(() => readRedemptionRequest(request(edit), terms)).toThrow();
});

test('the issuer refuses a redemption request the shop did not sign', () => {
  const blob = decode(request());

  expect(() =>
    readRedemptionRequest(encode({ ...blob, TxnSignature: '00'.repeat(64) }), terms),
  ).toThrow();
});

test('the issuer refuses a redemption request signed by a key that is not the shop account’s master key', () => {
  const other = keypairFromEntropy(new Uint8Array(16).fill(22), 'ed25519');
  const tx = redemptionBatchTx({
    baseFee: 10n,
    count: 3n,
    faceDrops: FACE,
    id: PROGRAM_ID,
    issuer: issuerKey.address,
    issuerSequence: 40,
    lastLedgerSequence: 1000,
    shop: shopKey.address,
    shopSequence: 7,
  });
  // A regular key would sign like this; signTransaction refuses a key that is not the Account's.
  const unsigned = { ...tx, SigningPubKey: other.publicKey };
  const blob = encode({
    ...unsigned,
    TxnSignature: bytesToHex(ed25519.sign(encodeForSigning(unsigned), other.privateKey)),
  });

  expect(verifyTransaction(blob)).toBe(true);
  expect(() => readRedemptionRequest(blob, terms)).toThrow();
});

test('expiry locks the whole issuance once, ahead of the clawbacks', () => {
  const clawbacks = [
    { count: 420n, holder: HOLDER },
    { count: 3n, holder: NEIGHBOR },
  ];

  expect(expiredReturnTxs({ clawbacks, id: MPT_ID, issuer: ISSUER, locked: false })).toEqual([
    { Account: ISSUER, Flags: 1, MPTokenIssuanceID: MPT_ID, TransactionType: 'MPTokenIssuanceSet' },
    clawbackVoucherTx({ count: 420n, holder: HOLDER, id: MPT_ID, issuer: ISSUER }),
    clawbackVoucherTx({ count: 3n, holder: NEIGHBOR, id: MPT_ID, issuer: ISSUER }),
  ]);
  expect(expiredReturnTxs({ clawbacks, id: MPT_ID, issuer: ISSUER, locked: true })).toEqual([
    clawbackVoucherTx({ count: 420n, holder: HOLDER, id: MPT_ID, issuer: ISSUER }),
    clawbackVoucherTx({ count: 3n, holder: NEIGHBOR, id: MPT_ID, issuer: ISSUER }),
  ]);
});

test('“this box’s voucher” needs the issuance naming the box and a payment the box itself sent to the issuer', () => {
  const box = { account: HOLDER, id: 'c1' };
  const funding = { campaignId: 'c1', drops: 1n, from: HOLDER, hash: 'A'.repeat(64), note: null };

  expect(isBoxVoucher({ box, fundings: [funding], terms: { box: 'c1' } })).toBe(true);
  expect(isBoxVoucher({ box, fundings: [funding], terms: { box: 'c2' } })).toBe(false);
  expect(isBoxVoucher({ box, fundings: [funding], terms: { box: null } })).toBe(false);
  expect(isBoxVoucher({ box, fundings: [], terms: { box: 'c1' } })).toBe(false);
  expect(isBoxVoucher({ box, fundings: [{ ...funding, from: SHOP }], terms: { box: 'c1' } })).toBe(
    false,
  );
  expect(
    isBoxVoucher({ box, fundings: [{ ...funding, campaignId: 'c2' }], terms: { box: 'c1' } }),
  ).toBe(false);
});

test('a box’s page looks only at issuers the box’s own account funded with a voucher-fund naming it, once each', () => {
  const box = { account: HOLDER, id: 'c1' };
  const fund = (from: string, issuer: string, campaignId = 'c1') =>
    landed(
      fundVoucherIssuerTx({
        boxAccount: from,
        campaignId,
        drops: 5_000_000n,
        voucherIssuer: issuer,
      }),
    );
  const plain = landed({
    Account: HOLDER,
    Amount: '1',
    Destination: SHOP,
    TransactionType: 'Payment',
  });

  expect(
    boxFundedIssuers(box, [
      fund(HOLDER, ISSUER),
      fund(HOLDER, ISSUER),
      fund(HOLDER, issuerKey.address, 'c2'),
      // Anyone can send a memo that names the box; only the box's account counts.
      fund(SHOP, issuerKey.address),
      plain,
    ]),
  ).toEqual([ISSUER]);
});

test('the share of outstanding vouchers the issuer can pay at face value is its free XRP over outstanding × face, at most 100%', () => {
  expect(
    payableShare({ availableDrops: 5_000_000n, faceDrops: 1_000_000n, outstanding: 10n }),
  ).toBe(50);
  expect(
    payableShare({ availableDrops: 3_333_333n, faceDrops: 1_000_000n, outstanding: 10n }),
  ).toBe(33);
  expect(
    payableShare({ availableDrops: 50_000_000n, faceDrops: 1_000_000n, outstanding: 10n }),
  ).toBe(100);
  expect(payableShare({ availableDrops: 0n, faceDrops: 1_000_000n, outstanding: 10n })).toBe(0);
  expect(
    payableShare({ availableDrops: 5_000_000n, faceDrops: 1_000_000n, outstanding: 0n }),
  ).toBeNull();
});

const UNACCEPTED = encodeAccountId(new Uint8Array(20).fill(9));
const WITHDRAWN = encodeAccountId(new Uint8Array(20).fill(10));

const vouch = (subject: string, accepted = true, expired = false) => ({
  accepted,
  CredentialType: CREDENTIALS.UKETORI,
  expired,
  Issuer: ISSUER,
  Subject: subject,
});

test('a holder the issuer still allows without a live recipient or shop credential is listed for withdrawal', () => {
  const holders = [
    { allowed: true, count: 5n, holder: HOLDER },
    { allowed: true, count: 2n, holder: NEIGHBOR },
    { allowed: true, count: 0n, holder: SHOP },
    { allowed: true, count: 1n, holder: UNACCEPTED },
    { allowed: false, count: 1n, holder: WITHDRAWN },
  ];
  const credentials = [
    vouch(HOLDER),
    vouch(NEIGHBOR, true, true),
    // SHOP's credential was deleted: nothing on the ledger.
    vouch(UNACCEPTED, false),
    vouch(WITHDRAWN, true, true),
  ];

  expect(endedHolders({ credentials, holders, issuer: ISSUER })).toEqual([
    { allowed: true, count: 2n, holder: NEIGHBOR },
    { allowed: true, count: 0n, holder: SHOP },
    { allowed: true, count: 1n, holder: UNACCEPTED },
  ]);
});

test.each([
  ['an unlocked issuance', false, 0x66],
  ['an issuance-wide lock', true, 0x67],
])('%s reads as locked: %s', async (_case, locked, Flags) => {
  const { client } = fakeLedger({
    ledger_entry: () => ({ node: { Flags, MPTokenMetadata: '', OutstandingAmount: '2' } }),
  });

  expect(await readVoucherTerms(client, MPT_ID)).toMatchObject({
    locked,
    outstanding: 2n,
    requireAuth: true,
  });
});

test('a box’s voucher funded before its newest account_tx page is still found', async () => {
  const pages: Array<Json> = [
    {
      marker: 'older',
      transactions: [
        asJson(
          landed({ Account: HOLDER, Amount: '1', Destination: SHOP, TransactionType: 'Payment' }),
        ),
      ],
    },
    {
      transactions: [
        asJson(
          landed(
            fundVoucherIssuerTx({
              boxAccount: HOLDER,
              campaignId: 'c1',
              drops: 5_000_000n,
              voucherIssuer: ISSUER,
            }),
          ),
        ),
      ],
    },
  ];
  const metadata = programMetadata(1_000_000n);
  const { client } = fakeLedger({
    account_info: () => ({ account_data: { Balance: '11000000', OwnerCount: 1 }, ledger_index: 5 }),
    account_objects: () => ({ account_objects: [{ MPTokenMetadata: metadata, Sequence: 1 }] }),
    account_tx: () => pages.shift() ?? null,
    ledger_entry: () => ({
      node: { Flags: 0x66, MPTokenMetadata: metadata, OutstandingAmount: '4' },
    }),
  });

  expect(await readBoxVouchers(client, { account: HOLDER, id: 'c1' })).toEqual({
    partial: false,
    vouchers: [
      {
        availableDrops: 9_800_000n,
        faceDrops: 1_000_000n,
        id: MPT_ID,
        issuer: ISSUER,
        name: '輪島 食事券 商品券',
        outstanding: 4n,
        share: 100,
      },
    ],
  });
});

test('funding rows say truncated when the issuer’s history goes on past the pages read', async () => {
  const { client } = fakeLedger({
    account_tx: () => ({ marker: 'older', transactions: [] }),
  });

  expect(await readVoucherFundings(client, ISSUER)).toEqual({ rows: [], truncated: true });
});

test.each([
  ['still current', { issuerSequence: 40, ledger: 1000, shopSequence: 7 }, true],
  [
    'stale after the issuer sent something else',
    { issuerSequence: 41, ledger: 900, shopSequence: 7 },
    false,
  ],
  [
    'stale after the shop sent something else',
    { issuerSequence: 40, ledger: 900, shopSequence: 9 },
    false,
  ],
  ['stale past its last ledger', { issuerSequence: 40, ledger: 1001, shopSequence: 7 }, false],
])('a redemption request is %s', (_case, now, current) => {
  expect(
    isRedemptionCurrent({ issuerSequence: 40, lastLedgerSequence: 1000, shopSequence: 7 }, now),
  ).toBe(current);
});

test.each([
  ['paid when both legs applied', ['tesSUCCESS', 'tesSUCCESS'], 'paid'],
  ['refused when the ledger skipped both legs', [null, null], 'refused'],
  ['unknown when a leg could not be read', ['tesSUCCESS', 'unknown'], 'unknown'],
])('a submitted redemption is %s', (_case, results, outcome) => {
  expect(redemptionOutcome(results.map((result) => ({ hash: 'H', result })))).toBe(outcome);
});

const payoutHash = () => hashTransaction(encode(inner(decode(request()), 1)));

test.each([
  ['landed', () => payoutHash(), true],
  ['not on the ledger', () => 'F'.repeat(64), false],
])(
  'a stale redemption request reads as paid only when its payout %s',
  async (_case, onLedger, paid) => {
    const { client } = fakeLedger({
      tx: ({ transaction }) => {
        if (transaction !== onLedger()) {
          throw new ClientError({ message: 'tx: Transaction not found.', reason: 'rippled_error' });
        }

        return { meta: { TransactionResult: 'tesSUCCESS' }, validated: true };
      },
    });

    expect(await readRedemptionLanded(client, request())).toBe(paid);
  },
);

// The issuance's ledger entry, and HOLDER's ECO_UKETORI from ISSUER with `credentialFlags`; null = no such credential.
const eligibilityLedger = (issuanceFlags: number, credentialFlags: number | null) =>
  fakeLedger({
    ledger_entry: ({ credential }) => {
      if (!credential) {
        return { node: { Flags: issuanceFlags, MPTokenMetadata: '' } };
      }

      if (credentialFlags === null || credential.credential_type !== CREDENTIALS.UKETORI) {
        throw new Error('entryNotFound');
      }

      return {
        index: 'E'.repeat(64),
        node: {
          CredentialType: CREDENTIALS.UKETORI,
          Flags: credentialFlags,
          Issuer: ISSUER,
          Subject: HOLDER,
        },
      };
    },
  }).client;

test.each([
  ['cannot hold a RequireAuth voucher without the issuer’s credential', 0x66, null, false],
  ['can hold a RequireAuth voucher with an accepted recipient credential', 0x66, 0x1_00_00, true],
  ['can hold a voucher issued before RequireAuth without any credential', 0x62, null, true],
])('a wallet %s', async (_case, issuanceFlags, credentialFlags, canHold) => {
  expect(await readCanHold(eligibilityLedger(issuanceFlags, credentialFlags), MPT_ID, HOLDER)).toBe(
    canHold,
  );
});
