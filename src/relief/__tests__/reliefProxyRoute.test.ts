import { sql } from 'drizzle-orm';
import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { staffAction } from '../../../db/schema.ts';
import { POST } from '../../../routes/api/relief-ledger.ts';
import { RELIEF_ISSUER, RELIEF_PROXY } from '../../demo/scenario.ts';
import { errorOf, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { FEE_SETTINGS } from '../../xrpl/account.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { RLUSD_CURRENCY } from '../../xrpl/escrow.ts';
import { rippleTime } from '../../xrpl/rippleTime.ts';

const { hold, ledger, started, signed } = vi.hoisted(() => ({
  // Resolves the submission the test holds open; undefined lets every submission through.
  hold: { current: undefined as Promise<void> | undefined },
  // SAFETY: every test sets it in beforeEach before the route runs.
  ledger: { current: undefined as unknown },
  signed: new Array<TxJson>(),
  started: { count: 0 },
}));

// Signed in as relief staff: refusals for other accounts are in reliefStaffRoute.test.ts.
vi.mock('void/auth', () => ({ requireAuth: () => ({ id: 'staff', role: 'staff' }) }));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: { RELIEF_DEMO_SEED: 'configured', XRPL_NETWORK: 'xrpl:testnet' },
}));

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ledger.current }));

// The submit boundary: what the route would send to the ledger is recorded and answered with a hash.
vi.mock('../../demo/keys.ts', async (original) => ({
  ...(await original<typeof import('../../demo/keys.ts')>()),
  reliefWallet: () => ({ destroy: () => undefined, sign: () => ({ tx_blob: '' }) }),
}));

vi.mock('../../xrpl/send.ts', () => ({
  signAndSubmitAll: async (
    _client: RpcClient,
    txs: ReadonlyArray<TxJson>,
    { sign }: { sign: (txs: ReadonlyArray<TxJson>) => Promise<Array<string>> },
  ) => {
    started.count += 1;
    await hold.current;
    await sign(txs);
    signed.push(...txs);

    return txs.map((_tx, index) => ({ hash: `HASH${signed.length}-${index}` }));
  },
}));

// SAFETY: the request is handled by the route alone; Void's context adds members it never touches here.
const app = new Hono().post('/api/relief-ledger', partialFake<typeof POST, Handler>(POST));

const helper = testWallet(11).address;
const unfunded = testWallet(12).address;
const other = testWallet(13).address;

// Helpers already accredited for other households.
const [a, b, c] = [testWallet(14).address, testWallet(15).address, testWallet(16).address] as const;

type CredentialObject = {
  CredentialType: string;
  Expiration?: number;
  Issuer: string;
  Subject: string;
};

type Reply =
  | {
      account_data: { Balance: string; OwnerCount: number };
      account_flags?: { depositAuth: boolean };
      ledger_index: number;
    }
  | { account_objects: Array<CredentialObject> }
  | { node: { ReserveBaseDrops: string; ReserveIncrementDrops: string } }
  | { lines: Array<{ balance: string; currency: string; limit: string }> }
  | {
      index: string;
      node: { CredentialType: string; Flags: number; Issuer: string; Subject?: string };
    };

let holders: Array<{ expiration?: number; subject: string }> = [];
// Whether the household holds its RLUSD trust line.
let hasLine = true;

// The ECO_DAIRI credentials the route asked the ledger to create, by their Subject.
const proxyCredentialSubjects = () =>
  signed
    .filter(
      (tx) => tx.TransactionType === 'CredentialCreate' && tx.CredentialType === CREDENTIALS.DAIRI,
    )
    .map((tx) => tx.Subject);

beforeEach(() => {
  clearTables('relief_reservation', 'staff_action');
  signed.length = 0;
  started.count = 0;
  hold.current = undefined;
  holders = [];
  hasLine = true;

  // SAFETY: the route reads only the issuer's credential objects and whether the proxy's account exists.
  ledger.current = partialFake<
    {
      request: (
        method: string,
        params: {
          account?: string;
          credential?: { subject: string };
          index?: string;
          type?: string;
        },
      ) => Promise<Reply>;
    },
    RpcClient
  >({
    request: async (method, params) => {
      // Every household already holds its RLUSD trust line, so a proxy's finish would not fail tecNO_LINE.
      if (method === 'account_lines') {
        return {
          lines: hasLine ? [{ balance: '0', currency: RLUSD_CURRENCY, limit: '100000' }] : [],
        };
      }

      if (method === 'account_objects') {
        if (params.type === 'signer_list') {
          return { account_objects: [] };
        }

        return {
          account_objects: holders.map(({ expiration, subject }) => {
            const entry: CredentialObject = {
              CredentialType: CREDENTIALS.DAIRI,
              Issuer: RELIEF_ISSUER,
              Subject: subject,
            };

            if (expiration !== undefined) {
              entry.Expiration = expiration;
            }

            return entry;
          }),
        };
      }

      if (method === 'account_info' && params.account === unfunded) {
        throw new Error('actNotFound');
      }

      // Every household requires deposit authorization, so accepting its credential is a step the route really takes.
      if (method === 'account_info') {
        return {
          account_data: { Balance: '100000000', OwnerCount: 0 },
          account_flags: { depositAuth: true },
          ledger_index: 1,
        };
      }

      if (method === 'ledger_entry' && params.index === FEE_SETTINGS) {
        return { node: { ReserveBaseDrops: '1000000', ReserveIncrementDrops: '200000' } };
      }

      if (method === 'ledger_entry') {
        const subject = params.credential?.subject;

        if (holders.some((holder) => holder.subject === subject)) {
          return {
            index: 'AB'.repeat(32),
            node: {
              CredentialType: CREDENTIALS.DAIRI,
              Flags: 0x00_01_00_00,
              Issuer: RELIEF_ISSUER,
              Subject: subject,
            },
          };
        }

        throw new Error('entryNotFound');
      }

      if (params.account === unfunded) {
        throw new Error('actNotFound');
      }

      return { account_data: { Balance: '100000000', OwnerCount: 0 }, ledger_index: 1 };
    },
  });
});

const credential = (body: Record<string, string>) =>
  app.request('/api/relief-ledger', {
    body: JSON.stringify({ action: 'credential', householdId: 'hh-sato', ...body }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

test('a funded helper account is accredited as the household’s proxy', async () => {
  const res = await credential({ proxy: helper });

  expect(res.status).toBe(200);
  expect(proxyCredentialSubjects()).toEqual([helper]);
});

test('without a proxy the demo proxy is accredited, even when every helper place is taken', async () => {
  holders = [{ subject: a }, { subject: b }, { subject: c }];

  expect((await credential({})).status).toBe(200);
  expect(proxyCredentialSubjects()).toEqual([RELIEF_PROXY]);
});

test('a fourth account is refused, but one that already holds the credential is not', async () => {
  holders = [{ subject: a }, { subject: b }, { subject: c }];

  const full = await credential({ proxy: helper });

  expect(full.status).toBe(409);
  expect(await errorOf(full)).toBe('proxy_limit');
  expect(proxyCredentialSubjects()).toEqual([]);

  holders = [{ subject: helper }, { subject: b }, { subject: c }];

  expect((await credential({ proxy: helper })).status).toBe(200);
  expect(proxyCredentialSubjects()).toEqual([]);
});

test('a credential that has ended does not take a place, so the places come back after a day', async () => {
  const past = rippleTime(new Date(Date.now() - 60_000));

  holders = [{ subject: a }, { subject: b }, { expiration: past, subject: c }];

  expect((await credential({ proxy: helper })).status).toBe(200);
  expect(proxyCredentialSubjects()).toEqual([helper]);

  holders = [
    { subject: a },
    { subject: b },
    { expiration: rippleTime(new Date(Date.now() + 3_600_000)), subject: c },
  ];

  expect((await credential({ proxy: other })).status).toBe(409);
});

test('an account that is not on the ledger, a malformed address and a household that lets no proxy claim are refused', async () => {
  const missing = await credential({ proxy: unfunded });

  expect(missing.status).toBe(422);
  expect(await errorOf(missing)).toBe('proxy_not_funded');

  expect((await credential({ proxy: 'not-an-address' })).status).toBe(400);

  const notNeeded = await credential({ householdId: 'hh-tanaka', proxy: helper });

  expect(notNeeded.status).toBe(422);
  expect(await errorOf(notNeeded)).toBe('no_proxy_needed');
  expect(proxyCredentialSubjects()).toEqual([]);
});

test('two requests at once cannot both take the last place: the second is told to retry, and the slot frees afterwards', async () => {
  holders = [{ subject: a }, { subject: b }];

  const release = Promise.withResolvers<void>();

  hold.current = release.promise;

  const first = credential({ proxy: helper });

  await vi.waitFor(() => expect(started.count).toBeGreaterThan(0), { interval: 1 });

  const second = await credential({ proxy: other });

  expect(second.status).toBe(409);
  expect(await errorOf(second)).toBe('proxy_busy');

  release.resolve();
  hold.current = undefined;

  expect((await first).status).toBe(200);
  expect((await credential({ proxy: other })).status).toBe(200);
  expect(proxyCredentialSubjects()).toEqual([helper, other]);
});

test('a household with no RLUSD trust line is refused with 409 no_trust_line, and no proxy credential is made', async () => {
  hasLine = false;

  const res = await credential({ proxy: helper });

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'no_trust_line' });
  expect(proxyCredentialSubjects()).toEqual([]);
});

const revoke = (proxy: string) =>
  app.request('/api/relief-ledger', {
    body: JSON.stringify({ action: 'revokeProxy', proxy }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

test('staff end a proxy’s credential before its term: the issuer deletes it on the ledger, and who did it is kept', async () => {
  holders = [{ subject: helper }];

  const res = await revoke(helper);

  expect(res.status).toBe(200);
  expect(signed).toEqual([
    {
      Account: RELIEF_ISSUER,
      CredentialType: CREDENTIALS.DAIRI,
      Issuer: RELIEF_ISSUER,
      Subject: helper,
      TransactionType: 'CredentialDelete',
    },
  ]);
  expect(await db.select().from(staffAction)).toMatchObject([
    { action: 'revoke_proxy', actorId: 'staff', hashes: ['HASH1-0'], subject: helper },
  ]);
});

// The credential is already gone from the ledger, so staff still see the revocation.
test('a revocation the ledger took is answered even when the staff log cannot be written', async () => {
  holders = [{ subject: helper }];
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await db.run(sql`ALTER TABLE staff_action RENAME TO staff_action_down`);

  try {
    const res = await revoke(helper);

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ hashes: ['HASH1-0'] });
    expect(logged).toHaveBeenCalledWith('staff_action not recorded', expect.any(Error));
  } finally {
    await db.run(sql`ALTER TABLE staff_action_down RENAME TO staff_action`);
    logged.mockRestore();
  }
});

test('an account holding no proxy credential cannot be revoked, and nothing is sent', async () => {
  const res = await revoke(other);

  expect(res.status).toBe(404);
  expect(await errorOf(res)).toBe('not_a_proxy');
  expect(signed).toEqual([]);
});
