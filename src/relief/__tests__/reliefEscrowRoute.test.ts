import { sql } from 'drizzle-orm';
import { type ExecutionContext, type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { TxJson } from 'xrp-dev/codec';
import { reliefOracle, staffAction } from '../../../db/schema.ts';
import { POST } from '../../../routes/api/relief-ledger.ts';
import { MOCK_HOUSEHOLDS, RELIEF_ISSUER } from '../../demo/scenario.ts';
import { allowConsole } from '../../test/console.ts';
import { errorOf, fakeLedger, type Json, partialFake } from '../../test/fakes.ts';
import { attest } from '../../test/oracleAnswer.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { kvStore } from '../../test/voidKv.ts';
import { CANCEL_MARGIN_SECONDS } from '../../xrpl/escrow.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { rippleTime } from '../../xrpl/rippleTime.ts';
import { sha256Hex } from '../oracle.ts';

const { createGrantEscrows, createTopUpEscrow, sent } = vi.hoisted(() => ({
  createGrantEscrows: vi.fn<typeof import('../ledger.ts').createGrantEscrows>(),
  createTopUpEscrow: vi.fn<typeof import('../ledger.ts').createTopUpEscrow>(),
  sent: new Array<TxJson>(),
}));

// Signed in as relief staff: refusals for other accounts are in reliefStaffRoute.test.ts.
vi.mock('void/auth', () => ({ requireAuth: () => ({ id: 'staff', role: 'staff' }) }));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' },
}));

vi.mock('void/kv', () => import('../../test/voidKv.ts'));

const sato = MOCK_HOUSEHOLDS.find((household) => household.id === 'hh-sato')!;
const ELIGIBILITY = 'ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2';

// The donors' validated history; empty until a test puts the escrows it locked there.
const donorHistory = new Array<{ account: unknown; entry: Json }>();

// Sato has accepted the eligibility credential and no donor has an escrow open yet.
const ledger = fakeLedger({
  account_objects: () => ({ account_objects: [] }),
  account_tx: ({ account }) => ({
    transactions: donorHistory.flatMap((item) => (item.account === account ? [item.entry] : [])),
  }),
  ledger_entry: () => ({
    index: 'F'.repeat(64),
    node: {
      CredentialType: hexUtf8(ELIGIBILITY),
      Flags: 0x00_01_00_00,
      Issuer: RELIEF_ISSUER,
      Subject: sato.wallet,
    },
  }),
});

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ledger.client }));

// Each role signs as its public address from scenario.ts.
vi.mock('../../demo/keys.ts', async (original) => {
  const real = await original<typeof import('../../demo/keys.ts')>();

  return {
    ...real,
    reliefWallet: (_master: string, role: string) => {
      const address = real.RELIEF_ROLES.find(([name]) => name === role)![1];

      return { address, destroy: () => undefined, sign: () => ({ tx_blob: address }) };
    },
  };
});

vi.mock('../../xrpl/send.ts', () => ({
  signAndSubmitAll: async (_client: unknown, txs: ReadonlyArray<TxJson>) => {
    sent.push(...txs);

    return txs.map((_tx, index) => ({ hash: `${'A'.repeat(63)}${index}` }));
  },
}));

vi.mock('../ledger.ts', async (original) => ({
  ...(await original<typeof import('../ledger.ts')>()),
  createGrantEscrows,
  createTopUpEscrow,
}));

// SAFETY: the request is handled by the route alone; Void's context adds members it never touches here.
const app = new Hono().post('/api/relief-ledger', partialFake<typeof POST, Handler>(POST));

// SAFETY: the claim path only hands the push to `waitUntil`.
const executionCtx = partialFake<{ waitUntil: () => void }, ExecutionContext>({
  waitUntil: () => undefined,
});

const post = (body: Record<string, boolean | string | undefined>) =>
  app.request(
    '/api/relief-ledger',
    {
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    },
    undefined,
    executionCtx,
  );

const escrow = (fullTerm?: boolean) => post({ action: 'escrow', fullTerm, householdId: 'hh-sato' });

// 2026-12-10T06:00:00Z.
const NOW = Date.UTC(2026, 11, 10, 6);

const locked = (
  escrows: Array<{
    cancelAfterUnix: number;
    createHash: string;
    donorId: string;
    fulfillment: string;
  }>,
) => ({
  escrows,
  failed: escrows.length === 0 ? [{ donorId: 'national', error: 'tecINSUFFICIENT_FUNDS' }] : [],
  ok: true as const,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  clearTables('relief_oracle', 'relief_reservation', 'staff_action');
  kvStore.clear();
  createGrantEscrows.mockReset();
  createTopUpEscrow.mockReset();
  donorHistory.length = 0;
  sent.length = 0;
});

afterEach(() => {
  vi.useRealTimers();
});

// The donors' account_tx shows an escrow only once it is validated, so the one-open-grant check alone lets a double
// click lock the donors' RLUSD twice.
test('two escrow requests for one resident at once lock donor money once', async () => {
  const release = Promise.withResolvers<ReturnType<typeof locked>>();

  createGrantEscrows.mockReturnValueOnce(release.promise);

  const first = escrow();

  await vi.waitFor(() => expect(createGrantEscrows).toHaveBeenCalledOnce(), { interval: 1 });

  const second = await escrow();

  expect(second.status).toBe(409);
  expect(await errorOf(second)).toBe('already_open');
  expect(createGrantEscrows).toHaveBeenCalledOnce();

  // Every donor failed, so nothing is locked and the resident may ask again at once.
  release.resolve(locked([]));
  expect((await first).status).toBe(200);

  createGrantEscrows.mockResolvedValueOnce(
    locked([
      {
        cancelAfterUnix: 1_795_000_180,
        createHash: 'A'.repeat(64),
        donorId: 'national',
        fulfillment: `A0228020${'07'.repeat(32)}`,
      },
    ]),
  );
  expect((await escrow()).status).toBe(200);

  // That one locked money: the resident stays reserved until the ledger shows the escrow.
  expect((await escrow()).status).toBe(409);
  expect(createGrantEscrows).toHaveBeenCalledTimes(2);
});

// One donor key per account: two households at once would fill the same Sequence and both pass the donor's budget.
test('escrows for two households at once are locked one after the other', async () => {
  const release = Promise.withResolvers<ReturnType<typeof locked>>();

  createGrantEscrows.mockReturnValueOnce(release.promise);

  const first = escrow();

  await vi.waitFor(() => expect(createGrantEscrows).toHaveBeenCalledOnce(), { interval: 1 });

  const second = await post({ action: 'escrow', householdId: 'hh-tanaka' });

  expect(second.status).toBe(409);
  expect(await errorOf(second)).toBe('escrow_busy');
  expect(createGrantEscrows).toHaveBeenCalledOnce();

  release.resolve(locked([]));
  expect((await first).status).toBe(200);

  createGrantEscrows.mockResolvedValueOnce(locked([]));
  expect((await post({ action: 'escrow', householdId: 'hh-tanaka' })).status).toBe(200);
  expect(createGrantEscrows).toHaveBeenCalledTimes(2);
});

const lockedSato = (createHash: string) =>
  locked([
    {
      cancelAfterUnix: 1_795_000_180,
      createHash,
      donorId: 'national',
      fulfillment: `A0228020${'07'.repeat(32)}`,
    },
  ]);

test('a grant names the damage oracle’s attestation once there is one, and the first anchors it', async () => {
  // Before the oracle ran the statute alone decides, as it always did.
  createGrantEscrows.mockResolvedValueOnce(lockedSato('A'.repeat(64)));
  expect((await escrow()).status).toBe(200);
  expect(createGrantEscrows.mock.calls[0]![0].oracle).toBeUndefined();

  const attestation = '{"version":"xrpeco-damage-oracle/1"}';
  await db.insert(reliefOracle).values({
    attestation,
    createdAt: new Date(0),
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    sha256: sha256Hex(attestation),
  });
  clearTables('relief_reservation');

  for (const createHash of ['B'.repeat(64), 'C'.repeat(64)]) {
    createGrantEscrows.mockResolvedValueOnce(lockedSato(createHash));
    expect((await escrow()).status).toBe(200);
    clearTables('relief_reservation');
  }

  expect(createGrantEscrows.mock.calls.slice(1).map(([args]) => args.oracle)).toEqual([
    sha256Hex(attestation),
    sha256Hex(attestation),
  ]);
  expect(await db.select({ anchor: reliefOracle.anchor }).from(reliefOracle)).toEqual([
    { anchor: 'B'.repeat(64) },
  ]);
});

// Escrow for Household C: the ward tier and international yen the route sized its grant with.
const sizedNguyen = async () => {
  createGrantEscrows.mockResolvedValueOnce(locked([]));
  expect((await post({ action: 'escrow', householdId: 'hh-nguyen' })).status).toBe(200);
  clearTables('relief_reservation');

  const { result } = createGrantEscrows.mock.lastCall![0];

  return [result.wardTier, result.grants.find((grant) => grant.donorId === 'global')?.amountYen];
};

test('the international grant is sized by its ward’s tier in the stored attestation, the flat amount without one', async () => {
  expect(await sizedNguyen()).toEqual([0, 300_000]);

  const attestation = attest();
  await db.insert(reliefOracle).values({
    attestation,
    createdAt: new Date(0),
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    sha256: sha256Hex(attestation),
  });

  // Taito scores 73 in the attestation: tier 2, 150% of 300,000 yen.
  expect(await sizedNguyen()).toEqual([2, 450_000]);
});

// The escrows are already on the ledger: a 500 would hide them and hold the resident's reservation.
test('escrows the ledger took are answered even when the staff log cannot be written', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  createGrantEscrows.mockResolvedValueOnce(
    locked([
      {
        cancelAfterUnix: 1_795_000_180,
        createHash: 'C'.repeat(64),
        donorId: 'national',
        fulfillment: `A0228020${'07'.repeat(32)}`,
      },
    ]),
  );
  await db.run(sql`ALTER TABLE staff_action RENAME TO staff_action_down`);

  try {
    const res = await escrow();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ escrows: [{ createHash: 'C'.repeat(64) }] });
    expect(logged).toHaveBeenCalledWith('staff_action not recorded', expect.any(Error));
  } finally {
    await db.run(sql`ALTER TABLE staff_action_down RENAME TO staff_action`);
    logged.mockRestore();
  }
});

// The slot row expires on its own after two minutes; the escrows are on the ledger and must reach the page.
test('escrows the ledger took are answered even when the donor slot cannot be released', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  createGrantEscrows.mockImplementationOnce(async () => {
    await db.run(sql`ALTER TABLE relief_reservation RENAME TO relief_reservation_down`);

    return locked([
      {
        cancelAfterUnix: 1_795_000_180,
        createHash: 'D'.repeat(64),
        donorId: 'national',
        fulfillment: `A0228020${'07'.repeat(32)}`,
      },
    ]);
  });

  try {
    const res = await escrow();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ escrows: [{ createHash: 'D'.repeat(64) }] });
    expect(logged).toHaveBeenCalledWith('escrow slot not released', expect.any(Error));
  } finally {
    await db.run(sql`ALTER TABLE relief_reservation_down RENAME TO relief_reservation`);
    logged.mockRestore();
  }
});

test('locking escrows records which staff member did it and the escrows the ledger took; a refusal records nothing', async () => {
  createGrantEscrows.mockResolvedValueOnce({ ok: false, reason: 'already_paid' });
  expect((await escrow()).status).toBe(409);

  createGrantEscrows.mockResolvedValueOnce(
    locked([
      {
        cancelAfterUnix: 1_795_000_180,
        createHash: 'B'.repeat(64),
        donorId: 'national',
        fulfillment: `A0228020${'07'.repeat(32)}`,
      },
    ]),
  );
  expect((await escrow()).status).toBe(200);

  expect(await db.select().from(staffAction)).toMatchObject([
    { action: 'escrow', actorId: 'staff', hashes: ['B'.repeat(64)], subject: 'hh-sato' },
  ]);
});

// The terms of the EscrowCreates one request sends, in seconds from now.
const termsSent = async (fullTerm?: boolean) => {
  sent.length = 0;
  clearTables('relief_reservation');
  const now = rippleTime(new Date());

  expect((await escrow(fullTerm)).status).toBe(200);

  return sent.flatMap((tx) =>
    tx.TransactionType === 'EscrowCreate' ? [Number(tx.CancelAfter) - now] : [],
  );
};

const useRealEscrows = async () => {
  const { createGrantEscrows: real } =
    await vi.importActual<typeof import('../ledger.ts')>('../ledger.ts');
  createGrantEscrows.mockImplementation(real);
};

// The scenario's seconds make the return visible in a demo; a real grant runs for each donor's own days.
test('an escrow is cut for the demo seconds unless the full term is asked for', async () => {
  await useRealEscrows();

  expect(await termsSent()).toEqual([180, 120]);
  // 30 and 14 days.
  expect(await termsSent(true)).toEqual([2_592_000, 1_209_600]);
});

test.each<[string, () => void]>([
  ['locks nothing', () => createTopUpEscrow.mockResolvedValueOnce(locked([]))],
  [
    'throws',
    () => {
      // Hono logs the error it turns into a 500.
      allowConsole('error', /node down/);
      createTopUpEscrow.mockRejectedValueOnce(new Error('node down'));
    },
  ],
])('a top-up that %s frees the resident for the next request', async (_, firstCall) => {
  firstCall();
  await post({ action: 'topup', householdId: 'hh-sato' });

  createTopUpEscrow.mockResolvedValueOnce(locked([]));
  expect((await post({ action: 'topup', householdId: 'hh-sato' })).status).toBe(200);
  expect(createTopUpEscrow).toHaveBeenCalledTimes(2);
});

// fakeLedger answers JSON; the EscrowCreates sent are plain JSON data that TxJson describes more loosely.
// eslint-disable-next-line unicorn/prefer-structured-clone -- the round trip through text is what makes it Json
const asJson = (value: unknown): Json => JSON.parse(JSON.stringify(value));

// Puts the EscrowCreates this test sent into the donors' validated history, as the ledger lists them.
const validateSent = () =>
  donorHistory.push(
    ...sent.map((tx, index) => ({
      account: tx.Account,
      entry: asJson({
        hash: `${'A'.repeat(63)}${index}`,
        meta: {
          AffectedNodes: [
            {
              CreatedNode: {
                LedgerEntryType: 'Escrow',
                LedgerIndex: `${'E'.repeat(63)}${index}`,
                NewFields: {
                  Account: tx.Account,
                  Amount: tx.Amount,
                  CancelAfter: tx.CancelAfter,
                  Condition: tx.Condition,
                  Destination: tx.Destination,
                },
              },
            },
          ],
          TransactionResult: 'tesSUCCESS',
        },
        tx_json: { ...tx, date: rippleTime(new Date()), Sequence: 5000 + index },
        validated: true,
      }),
    })),
  );

test('staff get back the claim code of an open grant, and the household claims with it', async () => {
  await useRealEscrows();
  const res = await escrow();
  const [first] = v.parse(
    v.object({ escrows: v.array(v.object({ createHash: v.string(), fulfillment: v.string() })) }),
    await res.json(),
  ).escrows;
  validateSent();
  sent.length = 0;

  const code = await post({ action: 'code', createHash: first.createHash });

  expect(await code.json()).toEqual({ fulfillment: first.fulfillment });
  expect(await db.select().from(staffAction)).toContainEqual(
    expect.objectContaining({ action: 'code', actorId: 'staff', subject: first.createHash }),
  );

  const claim = await post({
    action: 'claim',
    createHash: first.createHash,
    fulfillment: first.fulfillment,
  });

  expect(claim.status).toBe(200);
  expect(await claim.json()).toEqual({ hashes: [`${'A'.repeat(63)}0`] });
  expect(sent).toEqual([
    expect.objectContaining({
      Fulfillment: first.fulfillment,
      OfferSequence: 5000,
      TransactionType: 'EscrowFinish',
    }),
  ]);
});

// The ledger checks CancelAfter against the last closed ledger, which trails the wall clock: a claim sent in the last
// seconds pays its fee and fails tecNO_PERMISSION.
test.each([
  [CANCEL_MARGIN_SECONDS + 1, 200],
  [CANCEL_MARGIN_SECONDS - 1, 409],
])('a claim %i seconds before the deadline answers %i', async (secondsLeft, status) => {
  await useRealEscrows();
  const [first] = v.parse(
    v.object({
      escrows: v.array(
        v.object({ cancelAfterUnix: v.number(), createHash: v.string(), fulfillment: v.string() }),
      ),
    }),
    await (await escrow()).json(),
  ).escrows;
  validateSent();
  sent.length = 0;
  vi.setSystemTime((first.cancelAfterUnix - secondsLeft) * 1000);

  const claim = await post({
    action: 'claim',
    createHash: first.createHash,
    fulfillment: first.fulfillment,
  });

  expect(claim.status).toBe(status);
  expect(sent.length).toBe(status === 200 ? 1 : 0);
});
