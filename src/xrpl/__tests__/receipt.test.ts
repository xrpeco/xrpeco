import { expect, test } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { partialFake } from '../../test/fakes.ts';
import { formatEscrowAmount } from '../escrow.ts';
import { formatXrp } from '../network.ts';
import { readReceipt, receiptParties } from '../receipt.ts';
import escrowCancelReal from './fixtures/escrow-cancel.json';
import escrowCreate from './fixtures/escrow-create.json';
import escrowFinish from './fixtures/escrow-finish.json';

// rippled's API v1 `tx` answer for testnet EscrowCancel 6D7865FE…, trimmed to the fields the page reads.
const escrowCancel = {
  Account: 'r4qJNmXsYcgcLEpThhTq7rnWB4fRcVouBi',
  date: 849_697_372,
  ledger_index: 217_368,
  meta: { AffectedNodes: [], TransactionResult: 'tesSUCCESS' },
  TransactionType: 'EscrowCancel',
  validated: true,
};

// SAFETY: readReceipt calls only `request('tx', …)`.
const clientAnswering = (answer: typeof escrowCancel) =>
  partialFake<object, RpcClient>({ request: async () => answer });

test('a validated transaction that moves no payment still shows its ledger close time', async () => {
  const receipt = await readReceipt(clientAnswering(escrowCancel), 'A'.repeat(64), null);

  // Ripple epoch 849697372 s = Unix 1796382172 s.
  expect(new Date(receipt.closedAt ?? 0).toISOString()).toBe('2026-12-04T11:02:52.000Z');
});

test('a transaction not yet validated has no close time', async () => {
  const receipt = await readReceipt(
    clientAnswering({ ...escrowCancel, validated: false }),
    'A'.repeat(64),
    null,
  );

  expect(receipt.closedAt).toBeNull();
});

// Real testnet `tx` answers (API v1) for one relief grant's create, a claimed grant and a returned grant.
test.each([
  [
    escrowCreate,
    '0.19 RLUSD',
    'rJfXExNoSFRzmXjmrvoCNhwmCScaJrW5db',
    'r4jtd6RDf64g5qqLrZdb3ucSzFhGLodbRE',
  ],
  [
    escrowFinish,
    '0.36 RLUSD',
    'rGHebFDqAvXx869LjeJuzAdjkyt2MDn6C',
    'rBaVenUCJRT4TDY3usxirgWWyrJsDd3ebF',
  ],
  // A cancel returns the amount to the owner, not to the destination that never claimed it.
  [
    escrowCancelReal,
    '0.36 RLUSD',
    'rwAnxStXFfGkbKGXvC1nRwVcEbi2bPcFEA',
    'rwAnxStXFfGkbKGXvC1nRwVcEbi2bPcFEA',
  ],
])(
  'an escrow transaction shows its amount and parties from the Escrow node (%#)',
  async (answer, amount, owner, to) => {
    // SAFETY: readReceipt calls only `request('tx', …)`.
    const client = partialFake<object, RpcClient>({ request: async () => answer });
    const { escrow } = await readReceipt(client, 'A'.repeat(64), null);

    expect(escrow && formatEscrowAmount(escrow.amount, formatXrp)).toBe(amount);
    expect(escrow).toMatchObject({ owner, to });
  },
);

test('a finish or cancel sent by a keeper is looked up as a donation box by its owner and receiver too', async () => {
  // SAFETY: readReceipt calls only `request('tx', …)`.
  const finish = partialFake<object, RpcClient>({ request: async () => escrowFinish });
  // SAFETY: as above.
  const cancel = partialFake<object, RpcClient>({ request: async () => escrowCancelReal });

  expect(receiptParties(await readReceipt(finish, 'A'.repeat(64), null))).toEqual([
    'rcTSW8Cr24U2puW5wQvQmRyF338P74Moy',
    'rGHebFDqAvXx869LjeJuzAdjkyt2MDn6C',
    'rBaVenUCJRT4TDY3usxirgWWyrJsDd3ebF',
  ]);
  expect(receiptParties(await readReceipt(cancel, 'A'.repeat(64), null))).toEqual([
    'rBT4o2fo6dhe3c2gYPvUrzvkzyH2VzbF9v',
    'rwAnxStXFfGkbKGXvC1nRwVcEbi2bPcFEA',
  ]);
});
