import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { POST } from '../../../routes/api/relief-ledger.ts';
import { RELIEF_ROLES } from '../../demo/keys.ts';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../demo/scenario.ts';
import { fakeLedger, partialFake } from '../../test/fakes.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';

const { gate, sent } = vi.hoisted(() => ({
  gate: { entered: Promise.withResolvers<void>(), open: Promise.withResolvers<void>() },
  sent: new Array<{ signer: string; txs: ReadonlyArray<TxJson> }>(),
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' },
}));

// Each role signs as its public address from scenario.ts; the "signature" names the signer.
vi.mock('../../demo/keys.ts', async (original) => {
  const real = await original<typeof import('../../demo/keys.ts')>();

  return {
    ...real,
    reliefWallet: (_master: string, role: string) => {
      const address = real.RELIEF_ROLES.find(([name]) => name === role)![1];

      return {
        address,
        destroy: () => undefined,
        sign: () => ({ hash: 'A'.repeat(64), tx_blob: address }),
      };
    },
  };
});

vi.mock('../../xrpl/send.ts', () => ({
  signAndSubmitAll: async (
    _client: RpcClient,
    txs: ReadonlyArray<TxJson>,
    { sign }: { sign: (txs: ReadonlyArray<TxJson>) => Promise<Array<string>> },
  ) => {
    const [signer] = await sign(txs);

    gate.entered.resolve();
    await gate.open.promise;
    sent.push({ signer: String(signer), txs });

    return txs.map((_tx, index) => ({
      hash: `${'A'.repeat(63)}${index}`,
      transaction_result: 'tesSUCCESS',
    }));
  },
}));

const [national] = DONOR_LAYERS;
const sato = MOCK_HOUSEHOLDS.find((household) => !household.elderlyOrLowSignal)!;

// 2026-12-10T06:00:00Z is Ripple time 850197600; the grant's CancelAfter is 180 s later.
const created = 850_197_600 + RIPPLE_EPOCH;

// account_tx as the national donor's history lists it: one 22.45 RLUSD EscrowCreate to the Sato household.
const own = (account: string | undefined) => account === national!.wallet;

const createdEscrow = {
  hash: `00${'B'.repeat(62)}`,
  meta: {
    AffectedNodes: [
      {
        CreatedNode: {
          LedgerEntryType: 'Escrow',
          LedgerIndex: `00${'F'.repeat(62)}`,
          NewFields: {
            Account: national!.wallet,
            Amount: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '22.45' },
            CancelAfter: 850_197_780,
            Destination: sato.wallet,
          },
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: { date: 850_197_600, Sequence: 5000, TransactionType: 'EscrowCreate' },
  validated: true,
};

// The visitor's own EscrowCancel: the escrow is deleted and the donor's history shows it returned.
// The donor's history while the escrow is open.
const history = fakeLedger({
  account_objects: ({ account }) => ({
    account_objects: own(account)
      ? [
          {
            CancelAfter: 850_197_780,
            index: `00${'F'.repeat(62)}`,
            PreviousTxnID: `00${'B'.repeat(62)}`,
          },
        ]
      : [],
  }),
  account_tx: ({ account }) => ({ transactions: own(account) ? [createdEscrow] : [] }),
});

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => history.client }));

// No session at all: the visitor scanned a QR code and never signed in.
// SAFETY: the cancel path reads nothing Void adds to the context.
const app = new Hono().post('/api/relief-ledger', partialFake<typeof POST, Handler>(POST));

const cancel = () =>
  app.request('/api/relief-ledger', {
    body: JSON.stringify({ action: 'cancel' }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const at = (unix: number) => vi.useFakeTimers({ now: unix * 1000, toFake: ['Date'] });

beforeEach(() => {
  clearTables('relief_reservation');
  sent.length = 0;
  history.calls.length = 0;
  gate.entered = Promise.withResolvers();
  gate.open = Promise.withResolvers();
  gate.open.resolve();
});

afterEach(() => {
  vi.useRealTimers();
});

test('anyone, without signing in, returns an escrow the ledger already let expire', async () => {
  at(created + 180 + 30);

  const res = await cancel();

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ failed: [], hashes: [`${'A'.repeat(63)}0`] });
  expect(sent).toEqual([
    {
      signer: RELIEF_ROLES.find(([name]) => name === 'keeper')![1],
      txs: [
        expect.objectContaining({
          OfferSequence: 5000,
          Owner: national!.wallet,
          TransactionType: 'EscrowCancel',
        }),
      ],
    },
  ]);
});

// Anyone can press it, so a press while nothing is due must stay as cheap as the cron's minute: the ledger's list of
// open escrows answers, and the donors' transaction history (up to five pages each) is not read.
test('with nothing due, a press reads no transaction history', async () => {
  at(created + 60);

  const res = await cancel();

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'not_expired' });
  expect(history.calls).not.toContain('account_tx');
  expect(sent).toHaveLength(0);
});

test('two presses at once send the EscrowCancel once', async () => {
  at(created + 180 + 30);

  gate.open = Promise.withResolvers();

  const first = cancel();
  await gate.entered.promise;
  const second = await cancel();
  gate.open.resolve();

  expect(second.status).toBe(409);
  expect(await second.json()).toEqual({ error: 'cancel_busy' });
  expect((await first).status).toBe(200);
  expect(sent).toHaveLength(1);
});
