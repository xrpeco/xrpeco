import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { fakeLedger, type Json } from '../../test/fakes.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { readMemo } from '../../xrpl/meaning.ts';
import { refillDemo } from '../ops.ts';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../scenario.ts';

const { sent } = vi.hoisted(() => ({
  sent: new Array<{ role: string; txs: ReadonlyArray<TxJson> }>(),
}));

vi.mock('../keys.ts', async (original) => ({
  ...(await original<typeof import('../keys.ts')>()),
  reliefWallet: (_master: string, role: string) => ({
    destroy: () => undefined,
    // The "signature" is the role, so the test can see which household signed.
    sign: () => ({ tx_blob: role }),
  }),
}));

// signAndSubmitAll signs with whatever `sign` gives it; here the "wallet" is the role name, so the test sees who signed.
vi.mock('../../xrpl/send.ts', () => ({
  signAndSubmitAll: async (
    _client: RpcClient,
    txs: ReadonlyArray<TxJson>,
    { sign }: { sign: (txs: ReadonlyArray<TxJson>) => Promise<Array<string>> },
  ) => {
    const [role] = await sign(txs);

    sent.push({ role: String(role), txs });

    return txs.map((_tx, index) => ({ hash: `${role}-${index}` }));
  },
}));

const [national, metro] = DONOR_LAYERS;
const [sato] = MOCK_HOUSEHOLDS;
const created = 900_000_000;

const escrowFields = (donor: string, cancelAfter: number) => ({
  Account: donor,
  Amount: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '22.45' },
  CancelAfter: cancelAfter,
  Condition: 'A0258020',
  Destination: sato!.wallet,
});

// One escrow that national created and hh-sato claimed (a finished cycle), newest first as account_tx lists it.
const claimedCycle = (index: string) => [
  {
    hash: `F${index}`,
    meta: {
      AffectedNodes: [
        {
          DeletedNode: {
            FinalFields: escrowFields(national!.wallet, created + 60),
            LedgerEntryType: 'Escrow',
            LedgerIndex: index,
          },
        },
      ],
      TransactionResult: 'tesSUCCESS',
    },
    tx_json: { date: created + 90, TransactionType: 'EscrowFinish' },
    validated: true,
  },
  {
    hash: `C${index}`,
    meta: {
      AffectedNodes: [
        {
          CreatedNode: {
            LedgerEntryType: 'Escrow',
            LedgerIndex: index,
            NewFields: escrowFields(national!.wallet, created + 60),
          },
        },
      ],
      TransactionResult: 'tesSUCCESS',
    },
    tx_json: { date: created, Sequence: 11, TransactionType: 'EscrowCreate' },
    validated: true,
  },
];

let history: Array<Json> = [];
let ledgerEscrows: Array<{ index: string; PreviousTxnID: string }> = [];
let held = new Map<string, string>();

const own = (account: string | undefined) => account === national!.wallet;

const { client } = fakeLedger({
  account_lines: ({ account }) => {
    const balance = held.get(account ?? '');

    return {
      lines: balance === undefined ? [] : [{ balance, currency: RLUSD_CURRENCY, limit: '100000' }],
    };
  },
  account_objects: ({ account }) => ({ account_objects: own(account) ? ledgerEscrows : [] }),
  account_tx: ({ account }) => ({ transactions: own(account) ? history : [] }),
});

beforeEach(() => {
  sent.length = 0;
  history = claimedCycle('E1');
  held = new Map([
    [sato!.wallet, '22.45'],
    [national!.wallet, '4.35'],
    [metro!.wallet, '3'],
  ]);
  ledgerEscrows = [];
});

const memoOf = (tx: TxJson) => readMemo(tx, 'control', v.looseObject({ action: v.string() }));

test('what hh-sato claimed goes back to its donor as one Payment signed by hh-sato, marked as a refill', async () => {
  const result = await refillDemo(client, 'master', { dryRun: false });

  expect(sent).toHaveLength(1);
  expect(sent[0]?.role).toBe('hh-sato');

  const [tx] = sent[0]!.txs;

  expect(tx).toMatchObject({
    Account: sato!.wallet,
    Amount: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '22.45' },
    Destination: national!.wallet,
    TransactionType: 'Payment',
  });
  expect(memoOf(tx!)).toMatchObject({ action: 'refill' });
  expect(result).toMatchObject({
    hashes: ['hh-sato-0'],
    ok: true,
    payments: [{ amountRlusd: 22.45, donorId: 'national', householdId: 'hh-sato' }],
  });
});

test('a dry run plans the same payment and sends nothing; the donors show what they would hold', async () => {
  const result = await refillDemo(client, 'master', { dryRun: true });

  expect(sent).toEqual([]);
  expect(result).toMatchObject({ dryRun: true, hashes: [], ok: true });

  if (!result.ok) {
    throw new Error('expected a plan');
  }

  // 4.35 + 22.45 is 26.799999999999997 in floating point; the donor sees cents.
  expect(result.donors.find((donor) => donor.id === 'national')).toMatchObject({
    after: 26.8,
    incoming: 22.45,
    now: 4.35,
  });
});

test('while a relief escrow is still open nothing is planned or sent', async () => {
  // Created, not finished or cancelled, and not past its deadline.
  history = [
    {
      hash: 'COPEN',
      meta: {
        AffectedNodes: [
          {
            CreatedNode: {
              LedgerEntryType: 'Escrow',
              LedgerIndex: 'E2',
              NewFields: escrowFields(national!.wallet, created + 3600),
            },
          },
        ],
        TransactionResult: 'tesSUCCESS',
      },
      tx_json: { date: created, Sequence: 12, TransactionType: 'EscrowCreate' },
      validated: true,
    },
  ];

  expect(await refillDemo(client, 'master', { dryRun: false })).toEqual({
    ok: false,
    reason: 'escrows_open',
  });
  expect(sent).toEqual([]);
});

test('an escrow still on the ledger blocks the refill even when its create is out of the history window', async () => {
  // The history shows only the finished cycle; the open escrow is an object whose create the pages never reached.
  ledgerEscrows = [{ index: 'OLD', PreviousTxnID: 'OLDTX' }];

  expect(await refillDemo(client, 'master', { dryRun: false })).toEqual({
    ok: false,
    reason: 'escrows_open',
  });
  expect(sent).toEqual([]);
});
