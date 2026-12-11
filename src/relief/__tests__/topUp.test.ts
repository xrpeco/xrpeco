import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { claimPreimage } from '../../demo/keys.ts';
import {
  AFTERSHOCK_SCENARIO,
  DONOR_LAYERS,
  REPEAT_TOPUP_YEN,
  RELIEF_ISSUER,
  RELIEF_SCENARIO,
} from '../../demo/scenario.ts';
import { partialFake } from '../../test/fakes.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { memo as meaningMemo, readMemo } from '../../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import {
  buildTopUpEscrow,
  claimLayerOf,
  evaluateEligibility,
  evaluateTopUp,
  findHousehold,
  findZone,
  type LedgerGrant,
  ruleAmountRlusd,
  topUpEventOf,
} from '../engine.ts';
import {
  claimCodeFor,
  createTopUpEscrow,
  hasOpenGrant,
  readReliefGrants,
  residentRefs,
} from '../ledger.ts';
import { verifyGrant } from '../verify.ts';

const { signed } = vi.hoisted(() => ({
  signed: new Array<{ role: string; tx: TxJson }>(),
}));

vi.mock('../../demo/keys.ts', async (original) => ({
  ...(await original<typeof import('../../demo/keys.ts')>()),
  reliefWallet: (_master: string, role: string) => ({
    destroy: () => undefined,
    sign: (tx: TxJson) => {
      signed.push({ role, tx });

      return { tx_blob: '' };
    },
  }),
}));

vi.mock('../../xrpl/send.ts', () => ({
  signAndSubmitAll: async (
    _client: RpcClient,
    txs: ReadonlyArray<TxJson>,
    { sign }: { sign: (txs: ReadonlyArray<TxJson>) => Promise<Array<string>> },
  ) => {
    await sign(txs);

    return txs.map((_tx, index) => ({ hash: `HASH${index}` }));
  },
}));

// An open top-up is one whose CancelAfter is still ahead of this clock.
const NOW = new Date('2026-12-10T06:00:00Z');

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  signed.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

const MAIN = RELIEF_SCENARIO.eventCode;
const AFTER = AFTERSHOCK_SCENARIO.eventCode;
const pool = DONOR_LAYERS.find((donor) => donor.id === 'global')!;
const sato = findHousehold('hh-sato')!;
const satoResult = () => evaluateEligibility(sato, findZone(sato.zoneId)!);

const credential = (event: string) => ({
  CredentialType: hexUtf8(`ECO_RISAI_${event}`),
  Flags: 0x00_01_00_00,
  Issuer: RELIEF_ISSUER,
  Subject: sato.wallet,
});

const rippleNow = () => Math.floor(Date.now() / 1000) - RIPPLE_EPOCH;

// What the ledger holds: hh-sato's accepted credentials for `events`, and the pool's account history (`history`).
const ledgerHolding = (events: ReadonlyArray<string>, history: ReadonlyArray<unknown> = []) =>
  // SAFETY: the top-up reads only account_objects (credentials, escrows) and account_tx, the ledger calls these tests fake.
  partialFake<
    {
      request: (
        method: string,
        params: { account?: string; type?: string },
      ) => Promise<{
        account_objects?: ReadonlyArray<unknown>;
        transactions?: ReadonlyArray<unknown>;
      }>;
    },
    RpcClient
  >({
    request: async (method, params) => {
      if (method === 'account_objects') {
        return {
          account_objects:
            params.type === 'credential' && params.account === sato.wallet
              ? events.map(credential)
              : [],
        };
      }

      if (method === 'account_tx') {
        return { transactions: params.account === pool.wallet ? history : [] };
      }

      throw new Error(`unexpected RPC ${method}`);
    },
  });

// As the server builds it: the memo names the resident by the keyed commitment.
const plannedTopUp = (now: Date) =>
  buildTopUpEscrow({
    decision: evaluateTopUp(satoResult(), new Set([MAIN, AFTER]), AFTER),
    now,
    person: residentRefs('master', satoResult().govIdHash).person,
    result: satoResult(),
  })!;

const reliefMemoText = (createTx: TxJson) =>
  JSON.stringify(readMemo(createTx, 'relief', v.looseObject({})));

// An open top-up escrow on the pool's account, as account_tx lists it.
const topUpEntry = (hash: string, memoData: Parameters<typeof meaningMemo>[1]) => ({
  hash,
  meta: {
    AffectedNodes: [
      {
        CreatedNode: {
          LedgerEntryType: 'Escrow',
          LedgerIndex: hash,
          NewFields: {
            Account: pool.wallet,
            Amount: { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '0.06' },
            CancelAfter: rippleNow() + 3600,
            Condition: `A0258020${'B'.repeat(64)}810120`,
            Destination: sato.wallet,
          },
        },
      },
    ],
    TransactionResult: 'tesSUCCESS',
  },
  tx_json: {
    Memos: [meaningMemo('relief', memoData)],
    Sequence: 7,
    TransactionType: 'EscrowCreate',
    date: rippleNow() - 10,
  },
  validated: true,
});

test('the top-up needs both credentials on the ledger and a household that qualifies for the disaster', () => {
  const decide = (events: ReadonlyArray<string>) =>
    evaluateTopUp(satoResult(), new Set(events), AFTER);

  expect(decide([MAIN, AFTER])).toMatchObject({
    amountYen: REPEAT_TOPUP_YEN,
    donorId: 'global',
    eligible: true,
    eventCode: AFTER,
    priorEventCode: MAIN,
  });
  expect(decide([MAIN])).toMatchObject({ amountYen: 0, eligible: false });
  expect(decide([AFTER])).toMatchObject({ amountYen: 0, eligible: false });
  expect(decide([])).toMatchObject({ amountYen: 0, eligible: false });

  // Household E's home is only partly damaged: it qualifies for nothing, so holding both credentials pays nothing.
  const partial = findHousehold('hh-takahashi')!;
  const partialResult = evaluateEligibility(partial, findZone(partial.zoneId)!);

  expect(evaluateTopUp(partialResult, new Set([MAIN, AFTER]), AFTER).eligible).toBe(false);

  // A disaster never tops itself up.
  expect(evaluateTopUp(satoResult(), new Set([MAIN, AFTER]), MAIN).eligible).toBe(false);
});

test('a top-up escrow pays the pool’s flat amount, and its memo names the aftershock and the disaster it follows', () => {
  const escrow = plannedTopUp(new Date('2026-12-10T06:00:00Z'));

  expect(escrow.createTx).toMatchObject({ Account: pool.wallet, Destination: sato.wallet });
  expect(escrow.lockedRlusd).toBe(0.06);
  expect(JSON.parse(reliefMemoText(escrow.createTx))).toMatchObject({
    donor: 'global',
    event: AFTER,
    topup: MAIN,
    yen: REPEAT_TOPUP_YEN,
  });

  const memo = reliefMemoText(escrow.createTx);

  expect(ruleAmountRlusd({ lockedRlusd: escrow.lockedRlusd, memo })).toBe(632.91);
  expect(topUpEventOf(memo)).toBe(AFTER);
  expect(topUpEventOf(null)).toBeNull();
  // Its claim code comes from its own layer, so it never equals the pool's ordinary one.
  expect(claimLayerOf({ donorId: 'global', memo })).not.toBe('global');
  expect(claimLayerOf({ donorId: 'global', memo: null })).toBe('global');
});

test('a household holding both credentials gets the top-up, sent from the pool’s account', async () => {
  const outcome = await createTopUpEscrow({
    client: ledgerHolding([MAIN, AFTER]),
    eventCode: AFTER,
    master: 'master',
    result: satoResult(),
  });

  expect(outcome).toMatchObject({ failed: [], ok: true, escrows: [{ donorId: 'global' }] });
  expect(
    signed
      .filter(({ tx }) => tx.TransactionType === 'EscrowCreate')
      .map(({ role, tx }) => [role, tx.Account, tx.Destination, tx.Amount]),
  ).toEqual([
    [
      'global',
      pool.wallet,
      sato.wallet,
      { currency: RLUSD_CURRENCY, issuer: RLUSD_TESTNET_ISSUER, value: '0.06' },
    ],
  ]);
});

test('a household holding only this disaster’s credential gets no top-up, and nothing is sent', async () => {
  expect(
    await createTopUpEscrow({
      client: ledgerHolding([MAIN]),
      eventCode: AFTER,
      master: 'master',
      result: satoResult(),
    }),
  ).toEqual({ ok: false, reason: 'both_credentials_required' });
  expect(signed).toEqual([]);
});

test('one top-up per person and aftershock: a second one is refused while the first is open', async () => {
  const first = JSON.parse(reliefMemoText(plannedTopUp(NOW).createTx));

  expect(
    await createTopUpEscrow({
      client: ledgerHolding([MAIN, AFTER], [topUpEntry('H1', first)]),
      eventCode: AFTER,
      master: 'master',
      result: satoResult(),
    }),
  ).toEqual({ ok: false, reason: 'already_open' });
  expect(signed).toEqual([]);
});

const openTopUpGrants = async () => {
  const first = JSON.parse(reliefMemoText(plannedTopUp(NOW).createTx));

  return (await readReliefGrants(ledgerHolding([MAIN, AFTER], [topUpEntry('H1', first)]))).grants;
};

test('the ledger read gives a top-up the credentials its household holds', async () => {
  const grants = await openTopUpGrants();

  expect(grants).toMatchObject([{ donorId: 'global', heldEvents: [MAIN, AFTER] }]);
  expect(topUpEventOf(grants[0]!.memo)).toBe(AFTER);
});

test('an open top-up does not block the disaster’s own grant', async () => {
  expect(
    hasOpenGrant(await openTopUpGrants(), residentRefs('master', satoResult().govIdHash)),
  ).toBe(false);
});

const createdAt = NOW.getTime() / 1000;
const planned = plannedTopUp(new Date(createdAt * 1000));

// The top-up as the ledger would list it after its EscrowCreate, with the held credentials the grant read carries.
const topUpGrant = (
  overrides: Partial<
    Pick<LedgerGrant, 'cancelAfterUnix' | 'condition' | 'heldEvents' | 'lockedRlusd' | 'memo'>
  > = {},
): LedgerGrant => ({
  cancelAfterUnix: Number(planned.createTx.CancelAfter) + RIPPLE_EPOCH,
  condition: String(planned.createTx.Condition),
  createHash: 'A'.repeat(64),
  createdAtUnix: createdAt,
  donorId: 'global',
  donorTitle: '',
  heldEvents: [MAIN, AFTER],
  householdId: 'hh-sato',
  householdName: '',
  id: 'E'.repeat(64),
  lockedRlusd: planned.lockedRlusd,
  memo: reliefMemoText(planned.createTx),
  owner: pool.wallet,
  sequence: 1,
  settleHash: null,
  status: 'escrowed',
  useRestriction: '',
  zoneName: '',
  ...overrides,
});

test('a top-up verifies from the two credentials on the ledger', () => {
  const result = verifyGrant(topUpGrant());

  expect(result.verdict).toBe('PASS');
  expect(result.checks.map((check) => check.field)).toEqual([
    'credentials',
    'amount',
    'condition',
    'cancelAfter',
    'memo',
  ]);
});

test('a top-up whose aftershock credential is not on the ledger diverges on eligibility', () => {
  expect(
    verifyGrant(topUpGrant({ heldEvents: [MAIN] })).checks.map((check) => [check.field, check.ok]),
  ).toEqual([['eligibility', false]]);
});

const failingFields = (grant: LedgerGrant) =>
  verifyGrant(grant)
    .checks.filter((check) => !check.ok)
    .map((check) => check.field);

test('a top-up whose amount or memo was changed after the fact diverges on that field', () => {
  expect(failingFields(topUpGrant({ lockedRlusd: 0.07 }))).toEqual(['amount']);
  expect(
    failingFields(
      topUpGrant({
        memo: JSON.stringify({ ...JSON.parse(topUpGrant().memo!), yen: 200_000 }),
      }),
    ),
  ).toEqual(['memo']);
});

test('a top-up’s claim code is worked out again from the secret and its escrow, as an ordinary grant’s is', () => {
  const decision = evaluateTopUp(satoResult(), new Set([MAIN, AFTER]), AFTER);
  const escrow = buildTopUpEscrow({
    decision,
    now: new Date(createdAt * 1000),
    person: residentRefs('master', satoResult().govIdHash).person,
    preimageOf: (key) => claimPreimage('master', key),
    result: satoResult(),
  })!;
  const grant = topUpGrant({
    condition: String(escrow.createTx.Condition),
    cancelAfterUnix: Number(escrow.createTx.CancelAfter) + RIPPLE_EPOCH,
    memo: reliefMemoText(escrow.createTx),
  });

  expect(claimCodeFor('master', grant)).toBe(escrow.fulfillment);
});
