import { expect, test } from 'vite-plus/test';
import { fakeLedger } from '../../test/fakes.ts';
import { conditionOf } from '../condition.ts';
import {
  cancelDate,
  escrowCreateTx,
  escrowFinishTx,
  readEscrowEntry,
  readEscrows,
} from '../escrow.ts';
import { rippleTime } from '../rippleTime.ts';

const box = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const donor = 'rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3';
const { condition, fulfillment } = conditionOf(new Uint8Array(32));

test('PREIMAGE-SHA-256 of 32 zero bytes', () => {
  expect(conditionOf(new Uint8Array(32))).toEqual({
    condition: 'A025802066687AADF862BD776C8FC18B8E9F8E20089714856EE233B3902A591D0D5F2925810120',
    fulfillment: `A0228020${'00'.repeat(32)}`,
  });
});

test('rippleTime counts from 2000-01-01', () => {
  expect(rippleTime(new Date('2000-01-01T00:00:01.900Z'))).toBe(1);
});

const held = (id: string, extra: { Condition?: string; Sequence?: number } = {}) => ({
  Account: donor,
  Amount: '3000000',
  CancelAfter: 900_000_000,
  Condition: condition,
  Destination: box,
  PreviousTxnID: id,
  ...extra,
});

const BY_TICKET = '1F'.repeat(32);
const BY_SEQUENCE = '2E'.repeat(32);

// EscrowFinish names the escrow by the Sequence of its EscrowCreate, or by its Ticket when Sequence is 0. Escrows
// created after fixIncludeKeyletFields carry that Sequence themselves, so no lookup is needed.
test('released donations are finished with the sequence of the transaction that created them', async () => {
  const { client } = fakeLedger({
    account_objects: () => ({
      account_objects: [
        held(BY_TICKET),
        held(BY_SEQUENCE),
        held('3D'.repeat(32), { Condition: conditionOf(new Uint8Array(32).fill(1)).condition }),
        held('4C'.repeat(32), { Sequence: 9 }),
        { Account: donor },
      ],
    }),
    tx: ({ transaction }) =>
      transaction === BY_TICKET
        ? { tx_json: { Sequence: 0, TicketSequence: 42 } }
        : { Sequence: 7 },
  });

  const escrows = await readEscrows(client, box, (escrow) => escrow.Condition === condition);

  // A 36-byte fulfillment costs 33 + ⌊36 / 16⌋ = 35 base fees, at 15 drops each.
  expect(escrows.map((escrow) => escrowFinishTx(box, escrow, fulfillment))).toMatchObject([
    { Fee: '525', Fulfillment: fulfillment, OfferSequence: 42, Owner: donor },
    { Fee: '525', Fulfillment: fulfillment, OfferSequence: 7, Owner: donor },
    { Fee: '525', Fulfillment: fulfillment, OfferSequence: 9, Owner: donor },
  ]);
});

test('a donor can take the money back one year after depositing it', () => {
  const now = new Date('2026-11-21T00:00:00Z');
  const tx = escrowCreateTx({ account: donor, condition, destination: box, drops: 1n, now });

  // 2027-11-21T00:00:00Z in seconds since 2000-01-01.
  expect(tx.CancelAfter).toBe(880_070_400);
  expect(cancelDate({ ...held('5B'.repeat(32)), CancelAfter: 880_070_400, sequence: 1 })).toEqual(
    new Date('2027-11-21T00:00:00Z'),
  );
});

test('an escrow is read by its owner and sequence, or not at all when the ledger cannot say', async () => {
  const held = fakeLedger({
    ledger_entry: () => ({
      node: {
        Account: donor,
        Amount: '2000000',
        CancelAfter: 800_000_000,
        Destination: box,
        LedgerEntryType: 'Escrow',
        PreviousTxnID: 'A'.repeat(64),
      },
    }),
  });

  expect(await readEscrowEntry(held.client, donor, 7)).toMatchObject({
    Amount: '2000000',
    CancelAfter: 800_000_000,
    Destination: box,
    sequence: 7,
  });

  // Already finished or cancelled, no signal, a node that fails: all read as nothing.
  const gone = fakeLedger({
    ledger_entry: () => {
      throw new Error('entryNotFound');
    },
  });

  expect(await readEscrowEntry(gone.client, donor, 7)).toBeNull();
});

test('a box the ledger has never seen holds no escrows instead of failing', async () => {
  const { client } = fakeLedger({
    account_objects: () => {
      throw new Error('actNotFound: Account not found.');
    },
  });

  expect(await readEscrows(client, box, () => true)).toEqual([]);
});

test('other ledger failures still surface when reading escrows', async () => {
  const { client } = fakeLedger({
    account_objects: () => {
      throw new Error('slowDown');
    },
  });

  await expect(readEscrows(client, box, () => true)).rejects.toThrow('slowDown');
});
