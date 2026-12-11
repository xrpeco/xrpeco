import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import relief from '../../../crons/relief.ts';
import { reliefOracle } from '../../../db/schema.ts';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../demo/scenario.ts';
import { fakeLedger, type Json, partialFake } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { kvStore } from '../../test/voidKv.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import type { OracleAi } from '../oracleRun.ts';
import { CANCEL_SLOT, reserveResident } from '../reservation.ts';
import { ORACLE_SCENARIO } from '../verify.ts';
import { weatherFetch } from './weatherFixture.ts';

const { cancelResult, ledger, sent } = vi.hoisted(() => ({
  // What the ledger answers to the keeper's EscrowCancel.
  cancelResult: { value: 'tesSUCCESS' },
  ledger: { client: null as RpcClient | null },
  sent: new Array<TxJson>(),
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/kv', () => import('../../test/voidKv.ts'));

// The cron passes Pinata's key itself; only the gateway is read from the environment.
vi.mock('void/env', () => ({ env: { PINATA_GATEWAY: 'https://gateway.pinata.cloud/ipfs' } }));

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ledger.client }));

vi.mock('../../demo/keys.ts', async (original) => {
  const real = await original<typeof import('../../demo/keys.ts')>();

  return {
    ...real,
    reliefWallet: (_master: string, role: string) => {
      const address = real.RELIEF_ROLES.find(([name]) => name === role)![1];

      return {
        address,
        destroy: () => undefined,
        sign: () => ({ hash: 'C'.repeat(64), tx_blob: address }),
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
    await sign(txs);
    sent.push(...txs);

    return txs.map((tx) => ({
      hash: 'C'.repeat(64),
      transaction_result: tx.TransactionType === 'EscrowCancel' ? cancelResult.value : 'tesSUCCESS',
    }));
  },
}));

const [national] = DONOR_LAYERS;
const sato = MOCK_HOUSEHOLDS.find((household) => !household.elderlyOrLowSignal)!;
const env = { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' };

const at = (minute: number, second = 0) => Date.UTC(2026, 10, 28, 10, minute, second);

// SAFETY: the cron reads nothing from the controller or the context.
const runAt = async (ms: number, bindings: { AI?: OracleAi; PINATA_JWT?: string } = {}) => {
  vi.setSystemTime(ms);
  await relief(
    partialFake({ cron: '* * * * *', scheduledTime: ms }),
    partialFake({ ...env, ...bindings }),
    partialFake({}),
  );
};

// The national donor's open escrow to the Sato household, made at 10:00, that expires at `cancelAfterMs`.
const createOf = (cancelAfterMs: number) => ({
  hash: `CREATE${cancelAfterMs}`,
  meta: {
    AffectedNodes: [
      {
        CreatedNode: {
          LedgerEntryType: 'Escrow',
          LedgerIndex: `ESCROW${cancelAfterMs}`,
          NewFields: {
            Account: national!.wallet,
            Amount: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '22.45' },
            CancelAfter: cancelAfterMs / 1000 - RIPPLE_EPOCH,
            Destination: sato.wallet,
          },
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: { date: at(0) / 1000 - RIPPLE_EPOCH, Sequence: 7000, TransactionType: 'EscrowCreate' },
  validated: true,
});

// The donors' newest history page, which the receipts read every quiet minute (src/relief/receipts.ts).
let page: Array<Json> = [];

/** On the day receipts started (src/relief/receipts.ts), in UTC. */
const day = (hour: number, minute = 0, second = 0) => Date.UTC(2026, 11, 9, hour, minute, second);

// What the ledger holds on the donors' accounts: the national donor's open escrows, by their CancelAfter. Its history
// pages list none of them unless a test puts one on `page`, so each is read back through its create.
const ledgerHolds = (...cancelAfterMs: Array<number>) => {
  const creates = cancelAfterMs.map(createOf);
  const fake = fakeLedger({
    account_info: () => ({ account_data: { Sequence: 40 } }),
    account_nfts: () => ({ account_nfts: [], ledger_index: 100 }),
    account_objects: ({ account }) => ({
      account_objects:
        account === national!.wallet
          ? creates.map((create) => ({
              CancelAfter: create.meta.AffectedNodes[0]!.CreatedNode.NewFields.CancelAfter,
              index: create.meta.AffectedNodes[0]!.CreatedNode.LedgerIndex,
              PreviousTxnID: create.hash,
            }))
          : [],
    }),
    account_tx: () => ({ transactions: page }),
    tx: ({ transaction }) => creates.find((create) => create.hash === transaction),
  });
  ledger.client = fake.client;

  return fake.calls;
};

beforeEach(() => {
  // The oracle quotes the weather provider; no test reaches the network.
  vi.stubGlobal('fetch', weatherFetch);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  clearTables('relief_oracle', 'relief_reservation');
  kvStore.clear();
  sent.length = 0;
  cancelResult.value = 'tesSUCCESS';
  page = [];
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('a quiet minute reads one history page per donor and sends nothing', async () => {
  const empty = ledgerHolds();
  await runAt(at(7));

  const running = ledgerHolds(at(20));
  await runAt(at(8));

  // With no open escrow, or none past its CancelAfter: the receipts' newest page per donor; the keeper reads none.
  expect(
    [empty, running].map((calls) => calls.filter((method) => method === 'account_tx').length),
  ).toEqual([3, 3]);
  expect(sent).toEqual([]);
});

test('a quiet minute mints a new grant’s receipt; a minute with a return due leaves receipts to the next', async () => {
  const grant = createOf(day(11));
  ledgerHolds(day(11));
  page = [{ ...grant, tx_json: { ...grant.tx_json, date: day(10) / 1000 - RIPPLE_EPOCH } }];

  await runAt(day(10, 30));
  await runAt(day(11, 1, 1));

  expect(sent.map((tx) => tx.TransactionType)).toEqual(['NFTokenMint', 'EscrowCancel']);
});

test.each([
  ['30 seconds', 30],
  ['the whole 60-second grace', 60],
])(
  'an escrow expired %s ago is left to its visitor: the cron sends nothing',
  async (_, seconds) => {
    ledgerHolds(at(7));

    await runAt(at(7) + seconds * 1000);

    expect(sent).toEqual([]);
  },
);

test('an escrow expired 61 seconds ago is returned to its donor by the keeper', async () => {
  ledgerHolds(at(7), at(30));

  await runAt(at(8, 1));

  expect(sent).toEqual([
    expect.objectContaining({
      OfferSequence: 7000,
      Owner: national!.wallet,
      TransactionType: 'EscrowCancel',
    }),
  ]);
});

test('the damage oracle asks the model only in a minute with nothing to return, so a call that never ends holds up no return', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const asked: Array<number> = [];
  const ai = (answer: () => Promise<object>) => ({
    AI: {
      run: () => {
        asked.push(Date.now());

        return answer();
      },
    },
  });

  ledgerHolds(at(7));
  await runAt(
    at(8, 1),
    ai(() => new Promise(() => undefined)),
  );

  expect(sent.map((tx) => tx.TransactionType)).toEqual(['EscrowCancel']);

  ledgerHolds();
  await runAt(
    at(9),
    ai(async () => ({ response: 'no counts' })),
  );

  expect(asked).toEqual([at(9)]);
  expect(logged).toHaveBeenCalledWith('relief oracle: unusable answer', expect.any(String));
});

test('an escrow the keeper cannot return does not keep the damage oracle from running', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  cancelResult.value = 'tecNO_LINE';
  const asked: Array<number> = [];
  ledgerHolds(at(7));

  await runAt(at(8, 1), {
    AI: {
      run: async () => {
        asked.push(Date.now());

        return { response: 'no counts' };
      },
    },
  });

  expect(sent.map((tx) => tx.TransactionType)).toEqual(['EscrowCancel']);
  expect(asked).toEqual([at(8, 1)]);
  expect(logged).toHaveBeenCalledWith('relief oracle: unusable answer', expect.any(String));
  expect(logged).not.toHaveBeenCalledWith('relief cron: returns failed', expect.anything());
});

test('while a press on the page is returning the same escrows, the cron sends nothing', async () => {
  ledgerHolds(at(7));
  vi.setSystemTime(at(12, 1));
  await reserveResident(CANCEL_SLOT);

  await runAt(at(12, 1));

  expect(sent).toEqual([]);
});

test('an attestation without an IPFS copy is pinned again at minute 30 of the hour, not every minute', async () => {
  const CID = 'bafybeigdyrzt5sfp7udm7hu76uh7y26nf3efuylqabf3oclgtqy55fbzdi';
  const { event } = ORACLE_SCENARIO;
  await db.insert(reliefOracle).values({
    attestation: '{"event":"demo"}',
    createdAt: new Date(at(0)),
    event,
    ipfs: null,
    sha256: 'a'.repeat(64),
  });
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(Response.json({ IpfsHash: CID }));
  vi.stubGlobal('fetch', fetchMock);
  ledgerHolds();
  const bindings = { AI: { run: async () => ({ response: 'unused' }) }, PINATA_JWT: 'jwt' };

  await runAt(at(29), bindings);
  expect(fetchMock).not.toHaveBeenCalled();

  await runAt(at(30), bindings);
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const [row] = await db.select().from(reliefOracle).where(eq(reliefOracle.event, event));
  expect(row?.ipfs).toBe(`ipfs://${CID}`);

  await runAt(at(31), bindings);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
