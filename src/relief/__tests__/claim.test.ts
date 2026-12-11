import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { RELIEF_ROLES } from '../../demo/keys.ts';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS, RELIEF_ISSUER, RELIEF_PROXY } from '../../demo/scenario.ts';
import { fakeLedger, partialFake } from '../../test/fakes.ts';
import { FEE_SETTINGS } from '../../xrpl/account.ts';
import { conditionOf } from '../../xrpl/condition.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { memoText } from '../../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import type { LedgerGrant } from '../engine.ts';
import { evaluateEligibility, findZone } from '../engine.ts';
import { cancelExpiredGrants, claimGrant, createGrantEscrows } from '../ledger.ts';

const { batchResults, sent, unfunded } = vi.hoisted(() => ({
  batchResults: new Array<string | null>(),
  sent: new Array<{ signer: string; txs: ReadonlyArray<TxJson> }>(),
  unfunded: { address: '' },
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
        sign: () => ({ hash: 'F'.repeat(64), tx_blob: address }),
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

    // The metro donor holds no RLUSD in these tests' story: its EscrowCreate is refused.
    if (signer === unfunded.address) {
      throw new Error('tecINSUFFICIENT_FUNDS');
    }

    sent.push({ signer: String(signer), txs });

    return txs.map((_tx, index) => ({
      hash: `${sent.length.toString(16).toUpperCase().padStart(2, '0')}${'A'.repeat(61)}${index}`,
      transaction_result: 'tesSUCCESS',
    }));
  },
}));

// The ledger's answer per inner of each Batch, in order across batches; tesSUCCESS when none is set.
vi.mock('../../xrpl/batch.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/batch.ts')>()),
  submitBatch: async (
    _client: RpcClient,
    { account, inner }: { account: string; inner: ReadonlyArray<TxJson> },
  ) => {
    const before = sent.flatMap(({ txs }) => txs).length;
    sent.push({ signer: account, txs: inner });

    return inner.map((_tx, index) => ({
      hash: `${String(before + index).padStart(2, '0')}${'B'.repeat(62)}`,
      result: batchResults[before + index] ?? 'tesSUCCESS',
    }));
  },
}));

const [national] = DONOR_LAYERS;
const sato = MOCK_HOUSEHOLDS.find((household) => !household.elderlyOrLowSignal)!;
const elder = MOCK_HOUSEHOLDS.find((household) => household.elderlyOrLowSignal)!;
const address = (role: string) => RELIEF_ROLES.find(([name]) => name === role)![1];
const { condition, fulfillment } = conditionOf(new Uint8Array(32).fill(7));

// 2026-12-10T06:00:00Z is Ripple time 850197600; the grant runs 180 s.
const created = 850_197_600 + RIPPLE_EPOCH;

const grant = (household: (typeof MOCK_HOUSEHOLDS)[number]): LedgerGrant => ({
  lockedRlusd: 22.45,
  cancelAfterUnix: created + 180,
  condition,
  createHash: 'C'.repeat(64),
  createdAtUnix: created,
  donorId: 'national',
  donorTitle: 'National relief fund',
  householdId: household.id,
  householdName: household.name,
  id: 'E'.repeat(64),
  memo: null,
  owner: national!.wallet,
  sequence: 4412,
  settleHash: null,
  status: 'escrowed',
  useRestriction: '',
  zoneName: '',
});

const DAIRI_INDEX = 'D'.repeat(64);

const credentialLedger = (accepted: boolean) =>
  fakeLedger({
    ledger_entry: () => ({
      index: DAIRI_INDEX,
      node: {
        CredentialType: hexUtf8('ECO_DAIRI'),
        Flags: accepted ? 0x00_01_00_00 : 0,
        Issuer: RELIEF_ISSUER,
        Subject: RELIEF_PROXY,
      },
    }),
  }).client;

beforeEach(() => {
  batchResults.length = 0;
  sent.length = 0;
  unfunded.address = '';
});

afterEach(() => {
  vi.useRealTimers();
});

test('a household claims its own escrow: an EscrowFinish to the donor’s escrow with the claim code and its fee', async () => {
  await claimGrant(credentialLedger(true), 'master', grant(sato), fulfillment);

  expect(sent).toHaveLength(1);
  expect(sent[0]!.signer).toBe(sato.wallet);
  expect(sent[0]!.txs[0]).toMatchObject({
    Account: sato.wallet,
    Condition: condition,
    // base * (33 + floor(fulfillmentBytes / 16)) = 15 * (33 + floor(36 / 16)) = 15 * 35 drops.
    Fee: '525',
    Fulfillment: fulfillment,
    OfferSequence: 4412,
    Owner: national!.wallet,
    TransactionType: 'EscrowFinish',
  });
  expect(sent[0]!.txs[0]).not.toHaveProperty('CredentialIDs');
  expect(JSON.parse(memoText(sent[0]!.txs[0]!, 'release')!)).toMatchObject({
    credential: 'ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2',
  });
});

test('an older household’s escrow is finished by the proxy, naming its ECO_DAIRI credential', async () => {
  await claimGrant(credentialLedger(true), 'master', grant(elder), fulfillment);

  expect(sent[0]!.signer).toBe(RELIEF_PROXY);
  expect(sent[0]!.txs[0]).toMatchObject({
    Account: RELIEF_PROXY,
    CredentialIDs: [DAIRI_INDEX],
    Owner: national!.wallet,
  });
  // The memo cites what the ledger checked: the proxy's credential, as the offline proxy claim does.
  expect(JSON.parse(memoText(sent[0]!.txs[0]!, 'release')!)).toMatchObject({
    credential: 'ECO_DAIRI',
  });
});

test('without an accepted ECO_DAIRI credential the proxy signs nothing', async () => {
  await expect(
    claimGrant(credentialLedger(false), 'master', grant(elder), fulfillment),
  ).rejects.toThrow(/ECO_DAIRI/);
  expect(sent).toEqual([]);
});

// The EscrowCreate of the index-th expired grant, as account_tx and tx list it.
const createEntry = (index: number) => ({
  hash: `${String(index).padStart(2, '0')}${'B'.repeat(62)}`,
  meta: {
    AffectedNodes: [
      {
        CreatedNode: {
          LedgerEntryType: 'Escrow',
          LedgerIndex: `${String(index).padStart(2, '0')}${'F'.repeat(62)}`,
          NewFields: {
            Account: national!.wallet,
            Amount: {
              currency: RLUSD_CURRENCY,
              issuer: RLUSD_TESTNET_ISSUER,
              value: '22.45',
            },
            CancelAfter: 850_197_780,
            Condition: condition,
            Destination: sato.wallet,
          },
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: {
    date: 850_197_600,
    Sequence: 5000 + index,
    TransactionType: 'EscrowCreate',
  },
  validated: true,
});

const own = (account: string | undefined) => account === national!.wallet;

// The national donor's ledger: `count` open expired escrows, of which account_tx lists the first `listed`.
const historyWith = (count: number, listed = count) => {
  const entries = Array.from({ length: count }, (_, index) => createEntry(index));
  return fakeLedger({
    account_objects: ({ account }) => ({
      account_objects: own(account)
        ? entries.map((entry) => ({
            index: entry.meta.AffectedNodes[0]!.CreatedNode.LedgerIndex,
            PreviousTxnID: entry.hash,
          }))
        : [],
    }),
    account_tx: ({ account }) => ({ transactions: own(account) ? entries.slice(0, listed) : [] }),
    tx: ({ transaction }) => entries.find((entry) => entry.hash === transaction),
  }).client;
};

const at = (unix: number) => vi.useFakeTimers({ now: unix * 1000, toFake: ['Date'] });

test('an expired grant goes back to its donor only 10 seconds after CancelAfter', async () => {
  at(created + 180 + 10);
  expect((await cancelExpiredGrants(historyWith(1), 'master')).hashes).toEqual([]);
  expect(sent).toEqual([]);

  at(created + 180 + 11);
  await cancelExpiredGrants(historyWith(1), 'master');

  expect(sent[0]!.signer).toBe(address('keeper'));
  expect(sent[0]!.txs).toEqual([
    expect.objectContaining({
      Account: address('keeper'),
      OfferSequence: 5000,
      Owner: national!.wallet,
      TransactionType: 'EscrowCancel',
    }),
  ]);
});

test('with a grace, an expired grant goes back to its donor only after the grace has passed', async () => {
  at(created + 180 + 60);
  expect((await cancelExpiredGrants(historyWith(1), 'master', 300)).hashes).toEqual([]);
  expect(sent).toEqual([]);

  at(created + 180 + 301);
  await cancelExpiredGrants(historyWith(1), 'master', 300);

  expect(sent[0]!.txs).toEqual([
    expect.objectContaining({ OfferSequence: 5000, TransactionType: 'EscrowCancel' }),
  ]);
});

test('one run returns at most 20 grants, 8 to a Batch; the rest wait for the next minute', async () => {
  at(created + 3600);
  await cancelExpiredGrants(historyWith(21), 'master');

  expect(sent.map(({ txs }) => txs.length)).toEqual([8, 8, 4]);
});

test('an escrow a visitor already returned counts as returned; any other refusal is named', async () => {
  batchResults.push('tesSUCCESS', 'tecNO_TARGET', 'tecNO_PERMISSION');
  at(created + 3600);

  expect(await cancelExpiredGrants(historyWith(3), 'master')).toMatchObject({
    failed: [{ donorId: 'national', error: 'tecNO_PERMISSION' }],
    hashes: [`00${'B'.repeat(62)}`],
  });
});

test('an expired grant older than the history pages still goes back to its donor', async () => {
  at(created + 3600);
  await cancelExpiredGrants(historyWith(1, 0), 'master');

  expect(sent[0]!.txs).toEqual([
    expect.objectContaining({ OfferSequence: 5000, TransactionType: 'EscrowCancel' }),
  ]);
});

// The household's eligibility credential of `type` (accepted or not), no credential of any other type, and empty donor
// histories.
const escrowLedger = (accepted: boolean, type = 'ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2') =>
  partialFake<
    {
      request: (
        method: string,
        params?: { credential?: { credential_type: string }; index?: string },
      ) => Promise<object>;
    },
    RpcClient
  >({
    request: async (method, params) => {
      if (method !== 'ledger_entry') {
        return { transactions: [] };
      }

      if (params?.index === FEE_SETTINGS) {
        return { node: { ReserveBaseDrops: '1000000', ReserveIncrementDrops: '200000' } };
      }

      if (params?.credential?.credential_type !== hexUtf8(type)) {
        throw new Error('entryNotFound');
      }

      return {
        index: 'F'.repeat(64),
        node: {
          CredentialType: hexUtf8(type),
          Flags: accepted ? 0x00_01_00_00 : 0,
          Issuer: RELIEF_ISSUER,
          Subject: sato.wallet,
        },
      };
    },
  });

const eligibility = () => evaluateEligibility(sato, findZone(sato.zoneId)!);

test('no donor money is locked before the household has accepted its credential', async () => {
  expect(
    await createGrantEscrows({
      client: escrowLedger(false),
      master: 'master',
      result: eligibility(),
    }),
  ).toEqual({
    ok: false,
    reason: 'credential_required',
  });
  expect(sent).toEqual([]);
});

test('one donor failing keeps the other donors’ escrows and their claim codes', async () => {
  unfunded.address = address('metro');

  const created = await createGrantEscrows({
    client: escrowLedger(true),
    master: 'master',
    result: eligibility(),
  });

  expect(created.ok).toBe(true);
  expect(created.ok && created.failed).toEqual([
    { donorId: 'metro', error: 'tecINSUFFICIENT_FUNDS' },
  ]);
  expect(created.ok && created.escrows.map(({ donorId }) => donorId)).toEqual(['national']);
  expect(
    created.ok &&
      created.escrows.every(({ fulfillment: code }) => /^A0228020[0-9A-F]{64}$/.test(code)),
  ).toBe(true);
});

test('only this disaster’s ECO_RISAI_<event> lets donor money be locked, not an event-less ECO_RISAI', async () => {
  expect(
    await createGrantEscrows({
      client: escrowLedger(true, 'ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2'),
      master: 'master',
      result: eligibility(),
    }),
  ).toMatchObject({ failed: [], ok: true });
  expect(sent.flatMap(({ txs }) => txs.map((tx) => tx.TransactionType))).toEqual([
    'EscrowCreate',
    'EscrowCreate',
  ]);
  expect(
    await createGrantEscrows({
      client: escrowLedger(true, 'ECO_RISAI'),
      master: 'master',
      result: eligibility(),
    }),
  ).toEqual({
    ok: false,
    reason: 'credential_required',
  });
});
