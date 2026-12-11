import { expect, test } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { claimPreimage } from '../../demo/keys.ts';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS, RELIEF_ISSUER } from '../../demo/scenario.ts';
import { fakeLedger, partialFake } from '../../test/fakes.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { readAccountTx } from '../../xrpl/ledger.ts';
import { memo as meaningMemo } from '../../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../../xrpl/rippleTime.ts';
import { ELIGIBILITY_TYPE } from '../engine.ts';
import type { EscrowGrantStatus } from '../engine.ts';
import {
  buildDisbursementEscrows,
  evaluateEligibility,
  findZone,
  summarizeDonorFlows,
} from '../engine.ts';
import {
  claimCodeFor,
  createGrantEscrows,
  grantsFromAccountTx,
  hasClaimedGrant,
  hasOpenGrant,
  readReliefGrants,
  residentRefs,
} from '../ledger.ts';

const [national, metro] = DONOR_LAYERS;
const [sato] = MOCK_HOUSEHOLDS;
const created = 900_000_000;

const escrow = (account: string, cancelAfter: number, currency = RLUSD_CURRENCY) => ({
  Account: account,
  Amount: { currency, issuer: RLUSD_TESTNET_ISSUER, value: '300' },
  CancelAfter: cancelAfter,
  Condition: 'A0258020',
  Destination: sato!.wallet,
});

type EscrowFields = ReturnType<typeof escrow>;

type AffectedNode =
  | { CreatedNode: { LedgerEntryType: 'Escrow'; LedgerIndex: string; NewFields: EscrowFields } }
  | { DeletedNode: { FinalFields: EscrowFields; LedgerEntryType: 'Escrow'; LedgerIndex: string } };

const entry = (
  hash: string,
  date: number,
  tx: {
    Memos?: Array<{ Memo: { MemoData: string; MemoType: string } }>;
    Sequence?: number;
    TicketSequence?: number;
    TransactionType: string;
  },
  node: AffectedNode,
) => ({
  hash,
  meta: { AffectedNodes: [node], TransactionResult: 'tesSUCCESS' },
  tx_json: { date, ...tx },
  validated: true,
});

const createEntry = (hash: string, index: string, account: string, sequence: number) =>
  entry(
    hash,
    created,
    { Sequence: sequence, TransactionType: 'EscrowCreate' },
    {
      CreatedNode: {
        LedgerEntryType: 'Escrow',
        LedgerIndex: index,
        NewFields: escrow(account, created + 60),
      },
    },
  );

const deleteEntry = (hash: string, index: string, type: string, account: string) =>
  entry(
    hash,
    created + 90,
    { TransactionType: type },
    {
      DeletedNode: {
        FinalFields: escrow(account, created + 60),
        LedgerEntryType: 'Escrow',
        LedgerIndex: index,
      },
    },
  );

test('follows each escrow from EscrowCreate to the transaction that closed it', () => {
  // account_tx lists newest first; the parser must not depend on that.
  const grants = grantsFromAccountTx(
    [
      deleteEntry('F1', 'E1', 'EscrowFinish', national!.wallet),
      deleteEntry('C2', 'E2', 'EscrowCancel', metro!.wallet),
      createEntry('A1', 'E1', national!.wallet, 11),
      createEntry('A2', 'E2', metro!.wallet, 12),
      createEntry('A3', 'E3', national!.wallet, 13),
    ],
    created + RIPPLE_EPOCH + 30,
  );

  const byId = Object.fromEntries(grants.map((grant) => [grant.id, grant]));

  expect(byId.E1).toMatchObject({ settleHash: 'F1', status: 'claimed', donorId: 'national' });
  expect(byId.E2).toMatchObject({ settleHash: 'C2', status: 'reclaimed', donorId: 'metro' });
  expect(byId.E3).toMatchObject({
    lockedRlusd: 300,
    cancelAfterUnix: created + 60 + RIPPLE_EPOCH,
    createHash: 'A3',
    householdId: sato!.id,
    sequence: 13,
    status: 'escrowed',
  });
});

// EscrowCancel succeeds only once the ledger's close time is past CancelAfter, not at it.
// The agent's my_gifts reads its history with readAccountTx and builds the relief rows from it.
test('an escrow read through readAccountTx keeps the Sequence or TicketSequence that settles it, and sums in rule RLUSD', async () => {
  const ticketed = entry(
    'A4',
    created,
    { Sequence: 0, TicketSequence: 77, TransactionType: 'EscrowCreate' },
    {
      CreatedNode: {
        LedgerEntryType: 'Escrow',
        LedgerIndex: 'E4',
        NewFields: escrow(national!.wallet, created + 60),
      },
    },
  );
  const { client } = fakeLedger({
    account_tx: () => ({
      transactions: [createEntry('A1', 'E1', national!.wallet, 5000), ticketed],
    }),
  });

  const grants = grantsFromAccountTx(await readAccountTx(client, national!.wallet), created + 30);

  expect(grants.map(({ id, sequence }) => [id, sequence])).toEqual([
    ['E1', 5000],
    ['E4', 77],
  ]);
  // Each escrow locks 300 testnet RLUSD, which is 3,000,000 in the rule's RLUSD.
  expect(summarizeDonorFlows(grants)[0]).toMatchObject({
    claimedRlusd: 0,
    donorId: 'national',
    escrowedRlusd: 6_000_000,
    reclaimedRlusd: 0,
  });
});

test('an open escrow reads as expired from one second after CancelAfter; escrows that are not relief grants are ignored', () => {
  const foreign = entry(
    'X1',
    created,
    { Sequence: 5, TransactionType: 'EscrowCreate' },
    {
      CreatedNode: {
        LedgerEntryType: 'Escrow',
        LedgerIndex: 'E9',
        NewFields: escrow(national!.wallet, created + 60, 'USD'),
      },
    },
  );

  const at = (unix: number) =>
    grantsFromAccountTx([createEntry('A1', 'E1', national!.wallet, 11), foreign], unix).map(
      (grant) => [grant.id, grant.status],
    );

  expect(at(created + RIPPLE_EPOCH + 60)).toEqual([['E1', 'escrowed']]);
  expect(at(created + RIPPLE_EPOCH + 61)).toEqual([['E1', 'expired_ready']]);
});

const memo = (type: string, text: string) => ({
  Memo: { MemoData: hexUtf8(text), MemoType: hexUtf8(type) },
});

test('the relief memo the app attached comes back as text, and other memos are not mistaken for it', () => {
  const node = {
    CreatedNode: {
      LedgerEntryType: 'Escrow' as const,
      LedgerIndex: 'E1',
      NewFields: escrow(national!.wallet, created + 60),
    },
  };

  const [withMemo] = grantsFromAccountTx(
    [
      entry(
        'A1',
        created,
        {
          Memos: [memo('other/type', 'noise'), meaningMemo('relief', { donor: 'national' })],
          Sequence: 11,
          TransactionType: 'EscrowCreate',
        },
        node,
      ),
    ],
    created + RIPPLE_EPOCH,
  );

  const [withoutMemo] = grantsFromAccountTx(
    [createEntry('A2', 'E1', national!.wallet, 12)],
    created + RIPPLE_EPOCH,
  );

  expect(withMemo?.memo).toBe('{"donor":"national"}');
  expect(withoutMemo?.memo).toBeNull();
});

const settlementFor = (status: EscrowGrantStatus) =>
  status === 'claimed' || status === 'reclaimed'
    ? { settleHash: 'D'.repeat(64), status }
    : { settleHash: null, status };

const openGrantFor = (householdId: string, govIdHash: string, status: EscrowGrantStatus) => ({
  lockedRlusd: 1,
  cancelAfterUnix: 0,
  condition: null,
  createHash: 'C'.repeat(64),
  createdAtUnix: 0,
  donorId: 'national' as const,
  householdId,
  id: 'E1',
  memo: JSON.stringify({ donor: 'national', govHash: govIdHash.slice(0, 16) }),
  owner: national!.wallet,
  sequence: 1,
  ...settlementFor(status),
});

test('one open grant per resident: a second household record with the same ID hash is still refused', () => {
  const resident = 'A'.repeat(64);
  const refs = residentRefs('secret', resident);

  expect(hasOpenGrant([openGrantFor('hh-other', resident, 'escrowed')], refs)).toBe(true);
  expect(hasOpenGrant([openGrantFor('hh-other', resident, 'expired_ready')], refs)).toBe(true);
  expect(hasOpenGrant([openGrantFor('hh-sato', resident, 'claimed')], refs)).toBe(false);
  expect(hasOpenGrant([openGrantFor('hh-sato', 'B'.repeat(64), 'escrowed')], refs)).toBe(false);

  // Paid once in this disaster: not open, but a second grant needs staff to ask for it.
  expect(hasClaimedGrant([openGrantFor('hh-other', resident, 'claimed')], refs)).toBe(true);
  expect(hasClaimedGrant([openGrantFor('hh-sato', resident, 'reclaimed')], refs)).toBe(false);
});

// Grants made now name the resident by the keyed commitment; the older ones above by the unkeyed hash prefix.
const keyedGrantFor = (resident: string, secret: string) => ({
  ...openGrantFor('hh-other', resident, 'escrowed'),
  memo: JSON.stringify({ donor: 'national', person: residentRefs(secret, resident).person }),
});

test('a grant under the keyed commitment is found for its resident, and only with the secret that made it', () => {
  expect(
    hasOpenGrant([keyedGrantFor('A'.repeat(64), 'secret')], residentRefs('secret', 'A'.repeat(64))),
  ).toBe(true);
  expect(
    hasOpenGrant([keyedGrantFor('A'.repeat(64), 'secret')], residentRefs('secret', 'B'.repeat(64))),
  ).toBe(false);
  expect(
    hasOpenGrant(
      [keyedGrantFor('A'.repeat(64), 'other secret')],
      residentRefs('secret', 'A'.repeat(64)),
    ),
  ).toBe(false);
  expect(residentRefs('secret', 'A'.repeat(64)).person).toMatch(/^[0-9A-F]{32}$/);
});

// A donor's history grows with every demo cycle and refill. The one-open-grant rule must see all of it: an open grant
// a thousand transactions back still blocks a second one, and a history too long to read refuses rather than allow.
const satoResult = () => evaluateEligibility(sato!, findZone(sato!.zoneId)!);

// The browser that made an escrow can lose its claim code; the server works it out again from its secret and the
// escrow as the ledger shows it, and from nothing else.
test('a claim code comes back from the secret and the escrow, and not with another secret', () => {
  const [planned] = buildDisbursementEscrows({
    now: new Date('2026-12-01T00:00:00Z'),
    preimageOf: (key) => claimPreimage('secret', key),
    result: satoResult(),
  });

  const onLedger = {
    ...openGrantFor('hh-sato', satoResult().govIdHash, 'escrowed'),
    cancelAfterUnix: Number(planned!.createTx.CancelAfter) + RIPPLE_EPOCH,
    condition: String(planned!.createTx.Condition),
    donorId: planned!.donorId,
    memo: JSON.stringify({ donor: planned!.donorId, govHash: satoResult().govIdHash.slice(0, 16) }),
  };

  expect(claimCodeFor('secret', onLedger)).toBe(planned!.fulfillment);
  expect(claimCodeFor('another secret', onLedger)).toBeNull();
  expect(
    claimCodeFor('secret', { ...onLedger, cancelAfterUnix: onLedger.cancelAfterUnix + 1 }),
  ).toBeNull();
});

test('a keyed grant’s claim code comes back from the secret and the escrow as well', () => {
  const { person } = residentRefs('secret', satoResult().govIdHash);
  const [planned] = buildDisbursementEscrows({
    now: new Date('2026-12-01T00:00:00Z'),
    person,
    preimageOf: (key) => claimPreimage('secret', key),
    result: satoResult(),
  });

  const onLedger = {
    ...openGrantFor('hh-sato', satoResult().govIdHash, 'escrowed'),
    cancelAfterUnix: Number(planned!.createTx.CancelAfter) + RIPPLE_EPOCH,
    condition: String(planned!.createTx.Condition),
    donorId: planned!.donorId,
    memo: JSON.stringify({ donor: planned!.donorId, person }),
  };

  expect(claimCodeFor('secret', onLedger)).toBe(planned!.fulfillment);
});

const pagedLedger = (pages: number, openOnPage: number | null) => {
  const resident = satoResult().govIdHash;

  const open = entry(
    'D'.repeat(64),
    created,
    {
      Memos: [meaningMemo('relief', { donor: 'national', govHash: resident.slice(0, 16) })],
      Sequence: 21,
      TransactionType: 'EscrowCreate',
    },
    {
      CreatedNode: {
        LedgerEntryType: 'Escrow',
        LedgerIndex: 'E9',
        NewFields: escrow(national!.wallet, created + 30 * 86_400),
      },
    },
  );

  // SAFETY: createGrantEscrows reads the credential with ledger_entry and the histories with account_tx before it signs.
  type Answer =
    | { index: string; node: Record<string, number | string> }
    | { marker?: number; transactions: Array<ReturnType<typeof entry>> };

  return partialFake<
    { request: (method: string, params: { account?: string; marker?: number }) => Promise<Answer> },
    RpcClient
  >({
    request: async (method, params) => {
      if (method === 'ledger_entry') {
        return {
          index: 'F'.repeat(64),
          node: {
            CredentialType: hexUtf8(ELIGIBILITY_TYPE),
            Flags: 0x00_01_00_00,
            Issuer: RELIEF_ISSUER,
            Subject: sato!.wallet,
          },
        };
      }

      const page = params.marker ?? 0;

      const transactions: Array<ReturnType<typeof entry>> =
        params.account === national!.wallet && page === openOnPage ? [open] : [];

      return page + 1 < pages ? { marker: page + 1, transactions } : { transactions };
    },
  });
};

test('an open grant on the sixth page of a donor’s history still refuses a second grant', async () => {
  expect(
    await createGrantEscrows({
      client: pagedLedger(6, 5),
      master: 'master',
      result: satoResult(),
    }),
  ).toEqual({
    ok: false,
    reason: 'already_open',
  });
});

test('a donor history too long to read refuses the grant instead of assuming none is open', async () => {
  expect(
    await createGrantEscrows({
      client: pagedLedger(1000, null),
      master: 'master',
      result: satoResult(),
    }),
  ).toEqual({
    ok: false,
    reason: 'history_unread',
  });
});

test('readReliefGrants surfaces an open escrow whose create fell past DONOR_PAGES, and says the read is not complete', async () => {
  const oldCreateHash = 'E'.repeat(64);
  const { tx_json, ...answer } = createEntry(oldCreateHash, 'E_OLD', national!.wallet, 77);
  // A `tx` request without api_version is answered in v1: the transaction's fields and `meta` side by side.
  const oldEscrow = { ...tx_json, ...answer };

  // SAFETY: readReliefGrants only calls account_tx, account_objects and tx for unseen open escrows.
  const client = partialFake<
    {
      request: (
        method: string,
        params: { account?: string; transaction?: string },
      ) => Promise<
        | { marker?: string; transactions: Array<never> }
        | { account_objects: Array<{ index: string; PreviousTxnID: string }> }
        | typeof oldEscrow
      >;
    },
    RpcClient
  >({
    request: async (method, params) => {
      if (method === 'account_tx') {
        // The national donor has older history than the pages read.
        return {
          marker: params.account === national!.wallet ? 'older' : undefined,
          transactions: [],
        };
      }

      if (method === 'account_objects') {
        return {
          account_objects:
            params.account === national!.wallet
              ? [{ index: 'E_OLD', PreviousTxnID: oldCreateHash }]
              : [],
        };
      }

      if (method === 'tx' && params.transaction === oldCreateHash) {
        return oldEscrow;
      }

      throw new Error(`unexpected ${method}`);
    },
  });

  expect(await readReliefGrants(client, created + RIPPLE_EPOCH + 30)).toEqual({
    complete: false,
    grants: [
      expect.objectContaining({
        createHash: oldCreateHash,
        donorId: 'national',
        id: 'E_OLD',
        status: 'escrowed',
      }),
    ],
  });
});

test('grantsFromAccountTx parses IOU amounts via escrowMicro and skips zero or invalid values', () => {
  const makeWithValue = (
    hash: string,
    index: string,
    value: string,
    issuer = RLUSD_TESTNET_ISSUER,
  ) =>
    entry(
      hash,
      created,
      { Sequence: 1, TransactionType: 'EscrowCreate' },
      {
        CreatedNode: {
          LedgerEntryType: 'Escrow',
          LedgerIndex: index,
          NewFields: {
            Account: national!.wallet,
            Amount: { currency: RLUSD_CURRENCY, issuer, value },
            CancelAfter: created + 60,
            Condition: 'A0258020',
            Destination: sato!.wallet,
          },
        },
      },
    );

  const grants = grantsFromAccountTx(
    [
      makeWithValue('H1', 'E_SCI', '3.6e-1'),
      makeWithValue('H2', 'E_MICRO', '0.356789'),
      makeWithValue('H3', 'E_NAN', 'not-a-number'),
      makeWithValue('H4', 'E_ZERO', '0'),
      makeWithValue('H5', 'E_FAKE', '10', metro!.wallet),
    ],
    created + RIPPLE_EPOCH + 30,
  );

  const byId = Object.fromEntries(grants.map((grant) => [grant.id, grant.lockedRlusd]));

  expect(byId).toEqual({
    E_MICRO: 0.356789,
    E_SCI: 0.36,
  });
});
