import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { decode, type TxJson } from 'xrp-dev/codec';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../demo/scenario.ts';
import { fakeLedger, hash, type Json, testWallet } from '../../test/fakes.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import { TF_MUTABLE } from '../../xrpl/hankoNft.ts';
import { hexUtf8, utf8FromHex } from '../../xrpl/hex.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import { RECEIPT_TAXON, readReceiptBook, syncReceipts } from '../receipts.ts';
import { ESCROW_SLOT, reserveResident } from '../reservation.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// The real seed derives the pinned donor accounts; a test key per donor stands in for it.
vi.mock('../../demo/keys.ts', async (original) => ({
  ...(await original<typeof import('../../demo/keys.ts')>()),
  reliefWallet: (_master: string, role: string) =>
    testWallet(DONOR_LAYERS.findIndex((donor) => donor.id === role) + 1),
}));

const [national, metro, global] = DONOR_LAYERS.map((donor) => donor.wallet);
const fundOf = new Map(
  DONOR_LAYERS.map((donor, index) => [testWallet(index + 1).address, donor.wallet]),
);
const household = MOCK_HOUSEHOLDS[0]!.wallet;

const ESCROW = hash(0xa1);
const FINISH = hash(0xb1);

/** Ripple time on the day receipts start, `minute` minutes past 10:00 UTC. */
const at = (minute: number) => Date.UTC(2026, 11, 9, 10, minute) / 1000 - RIPPLE_EPOCH;

const validated = (txHash: string, tx: Record<string, Json>, nodes: Array<Json> = []) => ({
  hash: txHash,
  meta: { AffectedNodes: nodes, TransactionResult: 'tesSUCCESS' },
  tx_json: tx,
  validated: true,
});

const create = (fund: string, escrow: string, date = at(1)) =>
  validated(escrow, { Account: fund, date, TransactionType: 'EscrowCreate' }, [
    {
      CreatedNode: {
        LedgerEntryType: 'Escrow',
        LedgerIndex: hash(0xe0),
        NewFields: { Account: fund, Destination: household },
      },
    },
  ]);

const settle = (type: 'EscrowCancel' | 'EscrowFinish', fund: string, settleHash: string) =>
  validated(settleHash, { Account: household, date: at(5), TransactionType: type }, [
    {
      DeletedNode: {
        FinalFields: { Account: fund, PreviousTxnID: ESCROW },
        LedgerEntryType: 'Escrow',
        LedgerIndex: hash(0xe0),
      },
    },
  ]);

type Nft = { Flags: number; Issuer: string; NFTokenID: string; NFTokenTaxon: number; URI: string };

type Fund = { history: Array<Json>; nfts: Array<Nft>; sequence: number };

/**
 * The donor funds' accounts: each one's history page (newest first), the NFTs it holds and its Sequence. A receipt a
 * fund sends is applied to it. `refuse` answers the dry run of a send instead of tesSUCCESS.
 */
const ledgerOf = (refuse?: () => string | null) => {
  const funds = new Map<string, Fund>([
    [national, { history: [], nfts: [], sequence: 50 }],
    [metro, { history: [], nfts: [], sequence: 60 }],
    [global, { history: [], nfts: [], sequence: 70 }],
  ]);
  const fund = (address: string | undefined) => funds.get(address ?? '')!;
  const sent: Array<TxJson> = [];
  let minted = 0;

  const apply = (address: string, tx: TxJson) => {
    const { history, nfts } = fund(address);
    const uri = String(tx.URI);
    fund(address).sequence += 1;

    if (tx.TransactionType === 'NFTokenMint') {
      minted += 1;
      nfts.push({
        Flags: Number(tx.Flags),
        Issuer: address,
        NFTokenID: hash(0x10_00 + minted),
        NFTokenTaxon: Number(tx.NFTokenTaxon),
        URI: uri,
      });
    } else {
      nfts.find((item) => item.NFTokenID === tx.NFTokenID)!.URI = uri;
    }

    history.unshift(
      validated(hash(0x20_00 + sent.length), {
        Account: address,
        date: at(10 + sent.length),
        TransactionType: String(tx.TransactionType),
        URI: uri,
      }),
    );
  };

  const fake = fakeLedger({
    account_info: ({ account }) => ({ account_data: { Sequence: fund(account).sequence } }),
    account_nfts: ({ account }) => ({ account_nfts: fund(account).nfts, ledger_index: 100 }),
    account_tx: ({ account }) => ({ transactions: fund(account).history }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 100 }),
    ledger: () => ({ ledger_index: 100 }),
    simulate: () => ({ applied: false, engine_result: refuse?.() ?? 'tesSUCCESS' }),
    submit: ({ tx_blob }) => {
      const tx = decode(String(tx_blob));
      sent.push(tx);
      apply(fundOf.get(String(tx.Account))!, tx);

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: () => ({ meta: { TransactionResult: 'tesSUCCESS' }, validated: true }),
  });

  return { ...fake, apply, fund, sent };
};

const uriOf = (tx: TxJson | undefined) => utf8FromHex(String(tx?.URI));

beforeEach(() => {
  clearTables('relief_reservation');
});

test('a grant gets one mutable receipt, and a second run finds it and mints nothing', async () => {
  const ledger = ledgerOf();
  // Made the day before receipts started: it keeps none.
  ledger
    .fund(national)
    .history.push(create(national, ESCROW), create(national, hash(0xa0), at(-24 * 60)));

  const [first] = await syncReceipts(ledger.client, 'master');
  await syncReceipts(ledger.client, 'master');

  expect(first).toMatchObject({ donorId: 'national', escrow: ESCROW, kind: 'mint' });
  expect(ledger.sent).toEqual([
    expect.objectContaining({
      Flags: TF_MUTABLE,
      NFTokenTaxon: RECEIPT_TAXON,
      Sequence: 50,
      TransactionType: 'NFTokenMint',
    }),
  ]);
  expect(uriOf(ledger.sent[0])).toBe(`xrpeco:relief:locked:${ESCROW}`);
});

test.each([
  ['EscrowFinish', 'claimed'],
  ['EscrowCancel', 'returned'],
] as const)('after %s the receipt is rewritten to %s with that hash, once', async (type, state) => {
  const ledger = ledgerOf();
  ledger.fund(metro).history.push(create(metro, ESCROW));
  await syncReceipts(ledger.client, 'master');
  const [receipt] = ledger.fund(metro).nfts;

  ledger.fund(metro).history.unshift(settle(type, metro, FINISH));
  await syncReceipts(ledger.client, 'master');
  await syncReceipts(ledger.client, 'master');

  expect(ledger.sent.map((tx) => tx.TransactionType)).toEqual(['NFTokenMint', 'NFTokenModify']);
  expect(ledger.sent[1]).toMatchObject({ NFTokenID: receipt!.NFTokenID });
  expect(uriOf(ledger.sent[1])).toBe(`xrpeco:relief:${state}:${ESCROW}:${FINISH}`);
});

// A household may claim within the minute the escrow was made, before any run saw it locked.
test('a grant claimed before the first run is minted already claimed', async () => {
  const ledger = ledgerOf();
  ledger.fund(global).history.push(settle('EscrowFinish', global, FINISH), create(global, ESCROW));

  await syncReceipts(ledger.client, 'master');

  expect(ledger.sent).toHaveLength(1);
  expect(uriOf(ledger.sent[0])).toBe(`xrpeco:relief:claimed:${ESCROW}:${FINISH}`);
});

test('a spent budget reads and sends nothing; a budget of two leaves the newest grant for the next run', async () => {
  const ledger = ledgerOf();
  ledger.fund(national).history.push(create(national, ESCROW, at(3)));
  ledger.fund(metro).history.push(create(metro, hash(0xa2), at(1)));
  ledger.fund(global).history.push(create(global, hash(0xa3), at(2)));

  expect(await syncReceipts(ledger.client, 'master', 0)).toEqual([]);
  expect(ledger.calls).toEqual([]);

  const sends = await syncReceipts(ledger.client, 'master', 2);

  expect(sends.map((sent) => sent.donorId)).toEqual(['metro', 'global']);
  expect(ledger.sent).toHaveLength(2);
});

test('while staff lock escrows with the donor keys, no receipt is sent', async () => {
  const ledger = ledgerOf();
  ledger.fund(national).history.push(create(national, ESCROW));
  await reserveResident(ESCROW_SLOT);

  expect(await syncReceipts(ledger.client, 'master')).toEqual([]);
  expect(ledger.sent).toEqual([]);
});

test('a run that starts while another is sending mints nothing more', async () => {
  let second: ReturnType<typeof syncReceipts> | undefined;
  // The next cron minute begins while the first run's mint is at its dry run, before it reaches the ledger.
  const ledger = ledgerOf(() => {
    second ??= syncReceipts(ledger.client, 'master');

    return null;
  });
  ledger.fund(national).history.push(create(national, ESCROW));

  const first = await syncReceipts(ledger.client, 'master');

  expect([...first, ...(await second!)]).toEqual([
    expect.objectContaining({ escrow: ESCROW, kind: 'mint' }),
  ]);
  expect(ledger.sent).toHaveLength(1);
});

test('a send refused for its Sequence reads the fund again and sends once more on the new one', async () => {
  let refusals = 0;
  const ledger = ledgerOf(() => {
    if (refusals++ > 0) {
      return null;
    }

    // Another sender took Sequence 50 after the receipts were read.
    ledger.fund(national).sequence = 51;

    return 'tefPAST_SEQ';
  });
  ledger.fund(national).history.push(create(national, ESCROW));

  const [sent] = await syncReceipts(ledger.client, 'master');

  expect(sent).toMatchObject({ kind: 'mint' });
  expect(ledger.sent).toEqual([expect.objectContaining({ Sequence: 51 })]);
});

test('when the other run’s mint took the Sequence, the retry finds its receipt and mints nothing', async () => {
  const ledger = ledgerOf(() => {
    ledger.apply(national, {
      Account: national,
      Flags: TF_MUTABLE,
      NFTokenTaxon: RECEIPT_TAXON,
      TransactionType: 'NFTokenMint',
      URI: hexUtf8(`xrpeco:relief:locked:${ESCROW}`),
    });

    return 'tefPAST_SEQ';
  });
  ledger.fund(national).history.push(create(national, ESCROW));

  expect(await syncReceipts(ledger.client, 'master')).toEqual([]);
  expect(ledger.sent).toEqual([]);
  expect(ledger.fund(national).nfts).toHaveLength(1);
});

test('a Sequence refused twice is reported, not tried a third time', async () => {
  let dryRuns = 0;
  const ledger = ledgerOf(() => {
    dryRuns++;

    return 'tefPAST_SEQ';
  });
  ledger.fund(national).history.push(create(national, ESCROW));

  const [sent] = await syncReceipts(ledger.client, 'master');

  expect(sent).toMatchObject({ error: expect.stringContaining('tefPAST_SEQ') });
  expect(dryRuns).toBe(2);
});

test('the book lists each receipt with its state and the URIs it carried, oldest first', async () => {
  const ledger = ledgerOf();
  ledger.fund(national).history.push(create(national, ESCROW));
  await syncReceipts(ledger.client, 'master');
  ledger.fund(national).history.unshift(settle('EscrowCancel', national, FINISH));
  await syncReceipts(ledger.client, 'master');

  expect(await readReceiptBook(ledger.client)).toEqual([
    expect.objectContaining({
      donorId: 'national',
      escrow: ESCROW,
      history: [
        expect.objectContaining({ type: 'NFTokenMint', uri: `xrpeco:relief:locked:${ESCROW}` }),
        expect.objectContaining({
          type: 'NFTokenModify',
          uri: `xrpeco:relief:returned:${ESCROW}:${FINISH}`,
        }),
      ],
      settleHash: FINISH,
      state: 'returned',
    }),
  ]);
});
