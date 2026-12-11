import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { ClientError } from 'xrp-dev/client';
import { decode, encode, hashTransaction } from 'xrp-dev/codec';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import {
  buildBatch,
  mayHaveLanded,
  sendInBatches,
  submitBatch,
  submitSignedBatch,
} from '../batch.ts';
import { summarizeBatch } from '../batchSummary.ts';
import { keypairFromEntropy, signTransaction } from '../keys.ts';

const ACCOUNT = 'rUmPFmwBDoQJpfA3vRPbwCikGzDFEdYgBq';
const DEST = 'rsneKBVPGMaL9rsT32h5Z3XS8mUzgMQSuu';
const pay = (drops: string) => ({ Amount: drops, Destination: DEST, TransactionType: 'Payment' });

test('numbers inners after the outer, zeroes their fee and prices the outer', () => {
  const { hashes, tx } = buildBatch({
    account: ACCOUNT,
    baseFee: 10n,
    inner: [pay('1'), pay('2'), pay('3')],
    lastLedgerSequence: 99,
    mode: 'ALL_OR_NOTHING',
    sequence: 7,
  });

  expect(tx).toMatchObject({
    Fee: '50',
    Flags: 0x00_01_00_00,
    Sequence: 7,
    SourceTag: 4_539_215,
    TransactionType: 'Batch',
  });
  expect(tx.RawTransactions.map(({ RawTransaction }) => RawTransaction)).toEqual(
    [8, 9, 10].map((Sequence, index) => ({
      ...pay(String(index + 1)),
      Account: ACCOUNT,
      Fee: '0',
      Flags: 0x40_00_00_00,
      Sequence,
      SigningPubKey: '',
      SourceTag: 4_539_215,
    })),
  );
  expect(hashes).toEqual(
    tx.RawTransactions.map(({ RawTransaction }) => hashTransaction(encode(RawTransaction))),
  );
  expect(decode(encode(tx)).RawTransactions).toHaveLength(3);
});

test('charges an EscrowFinish fulfillment like a standalone finish', () => {
  const finish = {
    Condition: `A0258020${'00'.repeat(32)}810120`,
    Fulfillment: `A0228020${'00'.repeat(32)}`,
    OfferSequence: 3,
    Owner: DEST,
    TransactionType: 'EscrowFinish',
  };

  const { tx } = buildBatch({
    account: ACCOUNT,
    baseFee: 12n,
    inner: [finish, finish],
    lastLedgerSequence: 99,
    mode: 'INDEPENDENT',
    sequence: 1,
  });

  // 2 for the batch + 2 × (33 + ⌊36 bytes / 16⌋).
  expect(tx).toMatchObject({ Fee: String(12 * (2 + 2 * 35)), Flags: 0x00_08_00_00 });
});

const build = (count: number) => () =>
  buildBatch({
    account: ACCOUNT,
    baseFee: 10n,
    inner: Array.from({ length: count }, () => pay('1')),
    lastLedgerSequence: 99,
    mode: 'ALL_OR_NOTHING',
    sequence: 1,
  });

test('holds 2 to 8 transactions', () => {
  expect(build(1)).toThrow();
  expect(build(9)).toThrow();
  expect(build(8)().tx.RawTransactions).toHaveLength(8);
});

test('splits landed from skipped and failed inners and totals each side', () => {
  const summary = summarizeBatch(
    [
      { donor: 'a', drops: 1_000_000n },
      { donor: 'b', drops: 2_000_000n },
      { donor: 'c', drops: 4_000_000n },
    ],
    [
      { hash: 'H1', result: 'tesSUCCESS' },
      { hash: 'H2', result: null },
      { hash: 'H3', result: 'tecNO_TARGET' },
    ],
  );

  expect(summary.rows.map(({ donor, hash, landed }) => [donor, hash, landed])).toEqual([
    ['a', 'H1', true],
    ['b', 'H2', false],
    ['c', 'H3', false],
  ]);
  expect(summary.landedDrops).toBe(1_000_000n);
  expect(summary.missedDrops).toBe(6_000_000n);
  expect(summary.anySkipped).toBe(true);
});

test('RLUSD escrows are totalled in millionths, apart from the drops', () => {
  const summary = summarizeBatch(
    [{ drops: 0n, micro: 5_000_000n }, { drops: 0n, micro: 2_000_000n }, { drops: 3_000_000n }],
    [
      { hash: 'H1', result: 'tesSUCCESS' },
      { hash: 'H2', result: 'tecNO_LINE' },
      { hash: 'H3', result: 'tesSUCCESS' },
    ],
  );

  expect(summary).toMatchObject({
    landedDrops: 3_000_000n,
    landedMicro: 5_000_000n,
    missedDrops: 0n,
    missedMicro: 2_000_000n,
  });
});

test('a missing result counts as skipped, and a full success has none', () => {
  expect(
    summarizeBatch([{ drops: 1n }, { drops: 2n }], [{ hash: 'H', result: 'tesSUCCESS' }]),
  ).toMatchObject({ anySkipped: true, landedDrops: 1n, missedDrops: 2n });
  expect(summarizeBatch([{ drops: 1n }], [{ hash: 'H', result: 'tesSUCCESS' }]).anySkipped).toBe(
    false,
  );
});

test('sendInBatches keeps the results of earlier Batches when a later one throws, and says which inners applied', async () => {
  const txs = Array.from({ length: 10 }, (_, index) => pay(String(index + 1)));
  let calls = 0;

  const { error, results } = await sendInBatches(async (chunk) => {
    if (++calls === 2) {
      throw new Error('boom');
    }

    return chunk.map((_, index) => ({
      hash: `H${index}`,
      result: index === 1 ? 'tecNO_PERMISSION' : 'tesSUCCESS',
    }));
  }, txs);

  expect(error).toEqual(new Error('boom'));
  expect(results).toHaveLength(8);
  expect([0, 1, 7, 8].map((index) => mayHaveLanded(results, index))).toEqual([
    true,
    false,
    true,
    false,
  ]);
});

// Three gifts in one INDEPENDENT Batch: one lands, one is skipped (never on the ledger), and the node fails to answer
// for the third. The two that are known must still come back: hiding them makes a donor send the landed gift again.
test('submitBatch reports each inner, and an inner it cannot look up as unknown rather than failing the batch', async () => {
  const donor = testWallet(1);
  const box = testWallet(2).address;
  // Hash of each submitted transaction -> its Amount ('' for the outer Batch).
  const amounts = new Map<string, string>();

  const rawTransactions = v.object({
    RawTransactions: v.array(v.object({ RawTransaction: v.looseObject({ Amount: v.string() }) })),
  });

  const { client } = fakeLedger({
    account_info: () => ({
      account_data: { Balance: '100000000', Flags: 0, OwnerCount: 0, Sequence: 50 },
    }),
    fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 100 }),
    ledger: () => ({ ledger_index: 100 }),
    submit: ({ tx_blob }) => {
      amounts.set(hashTransaction(String(tx_blob)), '');

      for (const { RawTransaction } of v.parse(rawTransactions, decode(String(tx_blob)))
        .RawTransactions) {
        amounts.set(hashTransaction(encode(RawTransaction)), RawTransaction.Amount);
      }

      return { engine_result: 'tesSUCCESS', engine_result_message: '' };
    },
    tx: ({ transaction }) => {
      const amount = amounts.get(String(transaction));

      if (amount === '2000000') {
        throw new ClientError({
          message: 'txnNotFound: Transaction not found.',
          reason: 'rippled_error',
        });
      }

      if (amount === '3000000') {
        throw new ClientError({
          message: 'slowDown: You are placing too much load on the server.',
          reason: 'rippled_error',
        });
      }

      return { meta: { TransactionResult: 'tesSUCCESS' }, validated: true };
    },
  });

  const gift = (drops: string) => ({
    Account: donor.address,
    Amount: drops,
    Destination: box,
    TransactionType: 'Payment',
  });

  const results = await submitBatch(client, {
    account: donor.address,
    inner: [gift('1000000'), gift('2000000'), gift('3000000')],
    mode: 'INDEPENDENT',
    // The app's own signer: xrp-dev's Wallet refuses to sign a Batch it cannot inspect.
    sign: async (txs) =>
      txs.map(
        (tx) =>
          signTransaction(keypairFromEntropy(new Uint8Array(16).fill(1), 'ed25519'), tx).tx_blob,
      ),
  });

  expect(results.map(({ result }) => result)).toEqual(['tesSUCCESS', null, 'unknown']);
  // The unknown one may have landed: a second press must not send that gift again.
  expect([0, 1, 2].map((index) => mayHaveLanded(results, index))).toEqual([true, false, true]);
});

// Clio answers `tx` before its validated ledger, which every 'validated' read uses, has moved to the Batch's ledger.
test('submitSignedBatch resolves once the node reads the ledger that validated the Batch, so a reload sees it', async () => {
  let answered = false;
  // Looks at the validated ledger that still answer 899 after `tx` said 900.
  let behind = 2;

  const { client } = fakeLedger({
    ledger: () => ({ ledger_index: answered && behind-- <= 0 ? 900 : 899 }),
    submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
    tx: () => {
      answered = true;

      return { ledger_index: 900, meta: { TransactionResult: 'tesSUCCESS' }, validated: true };
    },
  });
  const payer = testWallet(1);
  const { tx_blob } = payer.sign({
    Account: payer.address,
    Amount: '1',
    Destination: DEST,
    Fee: '10',
    LastLedgerSequence: 920,
    Sequence: 50,
    TransactionType: 'Payment',
  });

  await submitSignedBatch(client, tx_blob, []);

  expect(await client.request('ledger', { ledger_index: 'validated' })).toEqual({
    ledger_index: 900,
  });
});
