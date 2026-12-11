import { expect, test } from 'vite-plus/test';
import { fakeLedger, paymentEntry, testWallet } from '../../test/fakes.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import {
  type BookCampaign,
  type HankoTxEntry,
  hanko,
  readHankoHistory,
  readHankoTx,
} from '../hanko.ts';
import { bookDate, sealOf } from '../seal.ts';

const me = 'rPilgrimxxxxxxxxxxxxxxxxxxxxxxxxx';
const other = 'rOtherxxxxxxxxxxxxxxxxxxxxxxxxxxx';
const fakeIssuer = 'rFakeIssuerxxxxxxxxxxxxxxxxxxxxxx';

const relief: BookCampaign = {
  account: 'rReliefxxxxxxxxxxxxxxxxxxxxxxxxxx',
  createdAt: Date.parse('2026-11-05T00:00:00Z'),
  id: 'relief',
  kind: 'RELIEF',
  prefecture: null,
  title: 'Noto relief',
};

const sonae: BookCampaign = {
  account: 'rSonaexxxxxxxxxxxxxxxxxxxxxxxxxxx',
  createdAt: Date.parse('2026-11-05T00:00:00Z'),
  id: 'sonae',
  kind: 'SONAE',
  prefecture: '熊本県',
  title: 'Kumamoto fund',
};

const pay = (hash: string, to: string, amount: string, at: string, result?: string): HankoTxEntry =>
  paymentEntry({ amount, at, from: me, hash, result, to });

const rippleState = (
  low: string,
  high: string,
  before: string,
  after: string,
  currency = RLUSD_CURRENCY,
) => ({
  ModifiedNode: {
    FinalFields: {
      Balance: { currency, issuer: 'rrrrrrrrrrrrrrrrrrrrBZbvji', value: after },
      HighLimit: { currency, issuer: high, value: '100000' },
      LowLimit: { currency, issuer: low, value: '0' },
    },
    LedgerEntryType: 'RippleState',
    PreviousFields: { Balance: { value: before } },
  },
});

const rlusdPay = (
  hash: string,
  to: string,
  value: string,
  at: string,
  {
    from = me,
    issuer = RLUSD_TESTNET_ISSUER,
    nodes,
    result = 'tesSUCCESS',
  }: {
    from?: string;
    issuer?: string;
    nodes?: Array<ReturnType<typeof rippleState>>;
    result?: string;
  } = {},
): HankoTxEntry => ({
  close_time_iso: at,
  hash,
  meta: {
    AffectedNodes: nodes ?? [
      rippleState(from, issuer, '100', String(100 - Number(value))),
      rippleState(issuer, to, '0', `-${value}`),
    ],
    delivered_amount: { currency: RLUSD_CURRENCY, issuer, value },
    TransactionResult: result,
  },
  tx_json: { Account: from, Destination: to, TransactionType: 'Payment' },
  validated: true,
});

const lock = (
  hash: string,
  to: string,
  amount: string | { currency: string; issuer: string; value: string },
  at: string,
  {
    account = me,
    sequence,
    ticketSequence,
  }: { account?: string; sequence?: number; ticketSequence?: number } = {},
): HankoTxEntry => {
  const txJson: NonNullable<HankoTxEntry['tx_json']> = {
    Account: account,
    Destination: to,
    TransactionType: 'EscrowCreate',
  };

  if (sequence !== undefined) {
    txJson.Sequence = sequence;
  }

  if (ticketSequence !== undefined) {
    txJson.TicketSequence = ticketSequence;
  }

  return {
    close_time_iso: at,
    hash,
    meta: {
      AffectedNodes: [
        { ModifiedNode: { LedgerEntryType: 'AccountRoot' } },
        {
          CreatedNode: {
            LedgerEntryType: 'Escrow',
            NewFields: { Account: account, Amount: amount, Destination: to },
          },
        },
      ],
      TransactionResult: 'tesSUCCESS',
    },
    tx_json: txJson,
    validated: true,
  };
};

const finish = (
  hash: string,
  owner: string,
  offerSequence: number,
  at: string,
  {
    account = sonae.account,
    amount = '5000000',
    destination = sonae.account,
    result = 'tesSUCCESS',
    validated = true,
  }: {
    account?: string;
    amount?: string;
    destination?: string;
    result?: string;
    validated?: boolean;
  } = {},
): HankoTxEntry => ({
  close_time_iso: at,
  hash,
  meta: {
    AffectedNodes: [
      {
        DeletedNode: {
          FinalFields: { Account: owner, Amount: amount, Destination: destination },
          LedgerEntryType: 'Escrow',
        },
      },
    ],
    TransactionResult: result,
  },
  tx_json: {
    Account: account,
    OfferSequence: offerSequence,
    Owner: owner,
    TransactionType: 'EscrowFinish',
  },
  validated,
});

const cancel = (
  hash: string,
  owner: string,
  offerSequence: number,
  at: string,
  {
    account = me,
    result = 'tesSUCCESS',
    validated = true,
  }: { account?: string; result?: string; validated?: boolean } = {},
): HankoTxEntry => ({
  close_time_iso: at,
  hash,
  meta: {
    AffectedNodes: [
      {
        DeletedNode: {
          FinalFields: { Account: owner, Amount: '5000000', Destination: sonae.account },
          LedgerEntryType: 'Escrow',
        },
      },
    ],
    TransactionResult: result,
  },
  tx_json: {
    Account: account,
    OfferSequence: offerSequence,
    Owner: owner,
    TransactionType: 'EscrowCancel',
  },
  validated,
});

test('one stamp per box, in the order first given, counting payments and escrows', () => {
  const book = hanko(
    me,
    [
      pay('A2', relief.account, '3000000', '2026-11-20T00:00:00Z'),
      lock('B1', sonae.account, '5000000', '2026-11-10T00:00:00Z'),
      pay('A1', relief.account, '2000000', '2026-11-15T00:00:00Z'),
      pay('X', relief.account, '9000000', '2026-11-12T00:00:00Z', 'tecUNFUNDED_PAYMENT'),
      pay('S', 'rShopxxxxxxxxxxxxxxxxxxxxxxxxxxxx', '1000000', '2026-11-02T00:00:00Z'),
      // Sent before the box opened (the organizer funding it): not an offering.
      pay('F', relief.account, '50000000', '2026-11-03T00:00:00Z'),
    ],
    [relief, sonae],
  );

  expect(
    book.map((stamp) => [stamp.campaign.id, stamp.count, stamp.drops, stamp.first.hash]),
  ).toEqual([
    ['sonae', 1, 5_000_000n, 'B1'],
    ['relief', 2, 5_000_000n, 'A1'],
  ]);
  expect(book[1]!.cranes.map((crane) => crane.hash)).toEqual(['A1', 'A2']);
});

test('stamps include official RLUSD gifts (plain and cross-currency) and keep XRP and RLUSD separate', () => {
  const book = hanko(
    me,
    [
      pay('X1', relief.account, '2000000', '2026-11-10T00:00:00Z'),
      // Plain RLUSD payment with both donor and box RippleState nodes: must count once.
      rlusdPay('R1', relief.account, '12.5', '2026-11-11T00:00:00Z'),
      // Cross-currency payment (donor spent XRP, box received RLUSD): only box RippleState moves.
      rlusdPay('R2', relief.account, '3.25', '2026-11-12T00:00:00Z', {
        nodes: [rippleState(RLUSD_TESTNET_ISSUER, relief.account, '-12.5', '-15.75')],
      }),
      // Fake issuer RLUSD: must be ignored.
      rlusdPay('FAKE', relief.account, '999', '2026-11-13T00:00:00Z', { issuer: fakeIssuer }),
      // Failed RLUSD payment: must be ignored.
      rlusdPay('FAIL', relief.account, '50', '2026-11-14T00:00:00Z', { result: 'tecPATH_PARTIAL' }),
    ],
    [relief],
    { rlusdIssuer: RLUSD_TESTNET_ISSUER },
  );

  expect(book).toHaveLength(1);
  const [stamp] = book;
  expect(stamp!.count).toBe(3);
  expect(stamp!.drops).toBe(2_000_000n);
  expect(stamp!.rlusdMicro).toBe(15_750_000n);
  expect(stamp!.states).toEqual({
    arrived: { count: 3, drops: 2_000_000n, micro: 15_750_000n },
    held: { count: 0, drops: 0n, micro: 0n },
    released: { count: 0, drops: 0n, micro: 0n },
    returned: { count: 0, drops: 0n, micro: 0n },
  });
});

test('an RLUSD-only donor still earns a stamp with zero XRP drops', () => {
  const book = hanko(
    me,
    [rlusdPay('R1', relief.account, '7.5', '2026-11-11T00:00:00Z')],
    [relief],
    { rlusdIssuer: RLUSD_TESTNET_ISSUER },
  );

  expect(book).toHaveLength(1);
  expect(book[0]).toMatchObject({
    count: 1,
    drops: 0n,
    first: { hash: 'R1' },
    rlusdMicro: 7_500_000n,
  });
  expect(book[0]!.states?.arrived).toEqual({ count: 1, drops: 0n, micro: 7_500_000n });
});

test('SONAE escrow transitions from held to released on matching EscrowFinish (Owner+OfferSequence) without double counting', () => {
  // Held first: no EscrowFinish yet.
  const create = lock('E1', sonae.account, '5000000', '2026-11-10T00:00:00Z', { sequence: 42 });
  const [heldStamp] = hanko(me, [create], [sonae]);

  expect(heldStamp!.count).toBe(1);
  expect(heldStamp!.drops).toBe(5_000_000n);
  expect(heldStamp!.states).toEqual({
    arrived: { count: 0, drops: 0n, micro: 0n },
    held: { count: 1, drops: 5_000_000n, micro: 0n },
    released: { count: 0, drops: 0n, micro: 0n },
    returned: { count: 0, drops: 0n, micro: 0n },
  });
  expect(heldStamp!.cranes[0]).toMatchObject({ hash: 'E1', state: 'held' });

  // Matching EscrowFinish submitted by the box (account_tx is newest-first).
  const fin = finish('F1', me, 42, '2026-11-15T00:00:00Z');
  const [releasedStamp] = hanko(me, [fin, create], [sonae]);

  expect(releasedStamp!.count).toBe(1);
  expect(releasedStamp!.drops).toBe(5_000_000n);
  expect(releasedStamp!.states).toEqual({
    arrived: { count: 0, drops: 0n, micro: 0n },
    held: { count: 0, drops: 0n, micro: 0n },
    released: { count: 1, drops: 5_000_000n, micro: 0n },
    returned: { count: 0, drops: 0n, micro: 0n },
  });
  expect(releasedStamp!.cranes[0]).toMatchObject({
    hash: 'E1',
    settleHash: 'F1',
    state: 'released',
  });
});

test('SONAE escrow transitions from held to returned on matching EscrowCancel (Owner+OfferSequence)', () => {
  const create = lock('E2', sonae.account, '8000000', '2026-11-10T00:00:00Z', {
    sequence: 0,
    ticketSequence: 77,
  });
  const cancelled = cancel('C2', me, 77, '2027-11-11T00:00:00Z');
  const [returnedStamp] = hanko(me, [cancelled, create], [sonae]);

  expect(returnedStamp!.count).toBe(1);
  // Returned funds went back to the donor, so active drops is 0 while returned records 8 XRP.
  expect(returnedStamp!.drops).toBe(0n);
  expect(returnedStamp!.states).toEqual({
    arrived: { count: 0, drops: 0n, micro: 0n },
    held: { count: 0, drops: 0n, micro: 0n },
    released: { count: 0, drops: 0n, micro: 0n },
    returned: { count: 1, drops: 8_000_000n, micro: 0n },
  });
  expect(returnedStamp!.cranes[0]).toMatchObject({
    hash: 'E2',
    settleHash: 'C2',
    state: 'returned',
  });
});

test('EscrowFinish or EscrowCancel with wrong Owner, wrong OfferSequence, or non-tesSUCCESS does not settle the pledge', () => {
  const create = lock('E3', sonae.account, '4000000', '2026-11-10T00:00:00Z', { sequence: 12 });
  const [stamp] = hanko(
    me,
    [
      create,
      finish('WRONG_SEQ', me, 13, '2026-11-11T00:00:00Z'),
      finish('WRONG_OWNER', other, 12, '2026-11-12T00:00:00Z'),
      finish('FAILED_FIN', me, 12, '2026-11-13T00:00:00Z', { result: 'tecCRYPTOCONDITION_ERROR' }),
      cancel('FAILED_CAN', me, 12, '2026-11-14T00:00:00Z', { result: 'tecNO_PERMISSION' }),
      cancel('UNVALIDATED', me, 12, '2026-11-15T00:00:00Z', { validated: false }),
    ],
    [sonae],
  );

  expect(stamp!.states).toEqual({
    arrived: { count: 0, drops: 0n, micro: 0n },
    held: { count: 1, drops: 4_000_000n, micro: 0n },
    released: { count: 0, drops: 0n, micro: 0n },
    returned: { count: 0, drops: 0n, micro: 0n },
  });
});

test('RLUSD SONAE escrow tracks held and released separately from XRP', () => {
  const createRlusd = lock(
    'ER1',
    sonae.account,
    { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '25' },
    '2026-11-10T00:00:00Z',
    { sequence: 55 },
  );
  const finRlusd = finish('FR1', me, 55, '2026-11-12T00:00:00Z');
  const [stamp] = hanko(me, [finRlusd, createRlusd], [sonae], {
    rlusdIssuer: RLUSD_TESTNET_ISSUER,
  });

  expect(stamp!.drops).toBe(0n);
  expect(stamp!.rlusdMicro).toBe(25_000_000n);
  expect(stamp!.states?.released).toEqual({ count: 1, drops: 0n, micro: 25_000_000n });
});

test('readHankoTx preserves Owner and OfferSequence from account_tx entries', async () => {
  const donor = testWallet(1).address;
  const { client } = fakeLedger({
    account_tx: () => ({
      transactions: [
        {
          close_time_iso: '2026-11-15T00:00:00Z',
          hash: 'F1',
          meta: { AffectedNodes: [], TransactionResult: 'tesSUCCESS' },
          tx_json: {
            Account: sonae.account,
            OfferSequence: 42,
            Owner: donor,
            TransactionType: 'EscrowFinish',
          },
          validated: true,
        },
      ],
    }),
  });

  const entries = await readHankoTx(client, donor);
  expect(entries[0]?.tx_json?.Owner).toBe(donor);
  expect(entries[0]?.tx_json?.OfferSequence).toBe(42);
});

test('readHankoTx with whole refuses a history longer than it reads', async () => {
  const { client } = fakeLedger({
    account_tx: () => ({ marker: { ledger: 1, seq: 1 }, transactions: [] }),
  });

  await expect(readHankoTx(client, testWallet(1).address, true)).rejects.toThrow(/longer than/);
  await expect(readHankoTx(client, testWallet(1).address)).resolves.toEqual([]);
});

test('readHankoHistory says a history longer than it reads is not complete, so the stamp book labels its totals', async () => {
  const { client } = fakeLedger({
    account_tx: () => ({ marker: { ledger: 1, seq: 1 }, transactions: [] }),
  });

  await expect(readHankoHistory(client, testWallet(1).address)).resolves.toEqual({
    complete: false,
    entries: [],
  });
});

test("money received by the address is not the address's offering", () => {
  const incoming = paymentEntry({
    at: '2026-11-20T00:00:00Z',
    from: relief.account,
    hash: 'IN',
    to: me,
  });

  expect(hanko(me, [incoming], [relief])).toEqual([]);
});

test('self-escrow by the box to itself is not a donor offering', () => {
  const selfLock = lock('SELF', sonae.account, '5000000', '2026-11-10T00:00:00Z', {
    account: sonae.account,
    sequence: 1,
  });

  expect(hanko(sonae.account, [selfLock], [sonae])).toEqual([]);
});

// A book printed today and one printed after a release must show the same seal for the same box.
test('the same box always gets the same seal', () => {
  expect(sealOf('6f1c0c2e-6a4b-4d0e-9a51-3b1f0d2c7e88', '能登')).toEqual({
    border: 'single',
    glyph: '能',
    inverse: false,
    outline: 'square',
    pattern: 'none',
    rotate: -12,
  });
});

test('two boxes get different seal looks', () => {
  expect(sealOf('box-0', '')).toMatchObject({
    border: 'single',
    outline: 'square',
    pattern: 'none',
    rotate: 11,
  });
  expect(sealOf('box-3', '')).toMatchObject({
    border: 'thick',
    outline: 'round',
    pattern: 'ring',
    rotate: -8,
  });
});

const glyph = (title: string) => sealOf('relief', title).glyph;

test('the glyph is the title’s first kanji, or 回', () => {
  expect(glyph('能登半島 地震')).toBe('能');
  expect(glyph('Kumamoto 熊本 fund')).toBe('熊');
  expect(glyph('Noto relief')).toBe('回');
  expect(glyph('くまもと')).toBe('回');
});

test('Japanese dates are written without an era', () => {
  expect(bookDate(new Date(2026, 10, 22, 9).getTime(), 'ja-JP')).toBe('2026年11月22日');
  expect(bookDate(new Date(2026, 10, 22, 9).getTime(), 'en-US')).toBe('November 22, 2026');
});
