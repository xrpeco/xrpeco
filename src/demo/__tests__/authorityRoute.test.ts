import { sql } from 'drizzle-orm';
import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createChallenge, loginMessage } from 'xrp-dev/auth';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import type { Wallet } from 'xrp-dev/wallet';
import { registerBinding, staffAction } from '../../../db/schema.ts';
import { POST, PUT } from '../../../routes/api/authority.ts';
import { VERIFY_ACTION } from '../../identity/residence.ts';
import { errorOf, fakeLedger, partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { ECO_APP } from '../../xrpl/app.ts';
import { CREDENTIALS } from '../../xrpl/credential.ts';
import { hexUtf8, utf8 } from '../../xrpl/hex.ts';

const CHALLENGE_SECRET = 'test-challenge-secret';
const ORIGIN = 'http://localhost';
const ISSUER = testWallet(1).address;
const WALLET_A_KEY = testWallet(2);
const WALLET_B_KEY = testWallet(3);
const WALLET_A = WALLET_A_KEY.address;
const WALLET_B = WALLET_B_KEY.address;
const WALLET_BY_ADDRESS = new Map([
  [WALLET_A, WALLET_A_KEY],
  [WALLET_B, WALLET_B_KEY],
]);
const { credentials, submitAs } = vi.hoisted(() => ({
  credentials: new Map<string, string>(),
  submitAs:
    vi.fn<
      (_client: RpcClient, _wallet: Wallet, txs: ReadonlyArray<TxJson>) => Promise<Array<string>>
    >(),
}));

// Counter staff: the PUT path is staff only.
vi.mock('void/auth', () => ({
  requireAuth: () => ({ emailVerified: true, id: 'u-counter', role: 'staff' }),
}));
vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: {
    ECO_CHALLENGE_SECRET: 'test-challenge-secret',
    RELIEF_DEMO_SEED: 'test-authority-seed',
    XRPL_NETWORK: 'xrpl:testnet',
  },
}));

vi.mock('../../relief/ledger.ts', () => ({
  submitAs,
  withRole: <T>(_master: string, _role: string, fn: (wallet: Wallet) => Promise<T>) =>
    fn(partialFake<{ address: string }, Wallet>({ address: ISSUER })),
}));

const ledger = fakeLedger({
  account_info: () => ({ account_data: { Balance: '20000000', Flags: 0 } }),
  ledger_entry: (params) => {
    const subject = params.credential?.subject ?? '';
    const link = credentials.get(subject);
    if (link === undefined) {
      throw new ClientError({ message: 'entryNotFound', reason: 'rippled_error' });
    }

    return {
      index: 'C'.repeat(64),
      node: {
        CredentialType: CREDENTIALS.JUMIN,
        Flags: 0x00_01_00_00,
        Issuer: ISSUER,
        Subject: subject,
        URI: hexUtf8(link),
      },
    };
  },
});

vi.mock('../../xrpl/serverClient.ts', () => ({ historyClient: () => ledger.client }));
// SAFETY: the request is handled by the route alone; Void's context adds members it never touches here.
const app = new Hono()
  .onError((_error, c) => c.json({ error: 'internal' }, 500))
  .post('/api/authority', partialFake<typeof POST, Handler>(POST))
  .put('/api/authority', partialFake<typeof PUT, Handler>(PUT));

const signedProof = async (wallet: Wallet) => {
  const challenge = await createChallenge(CHALLENGE_SECRET, { app: ECO_APP, origin: ORIGIN });

  return {
    challenge,
    publicKey: wallet.publicKey,
    signature: wallet.signMessage(
      utf8(loginMessage({ app: ECO_APP, challenge, name: VERIFY_ACTION, origin: ORIGIN })),
    ),
  };
};

const postAuthority = async (
  address: string,
  document = 'MYNUMBER-13108-0002',
  pin = 'eco2026',
  signer = WALLET_BY_ADDRESS.get(address)!,
) => {
  const proof = await signedProof(signer);

  return app.request('/api/authority', {
    body: JSON.stringify({
      address,
      ...proof,
      document,
      pin,
    }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
};

beforeEach(() => {
  clearTables('register_binding', 'staff_action', 'used_challenge');
  credentials.clear();
  submitAs.mockReset();
  submitAs.mockImplementation(async (_client, _wallet, txs) =>
    txs.map((_tx, index) => `${'F'.repeat(63)}${index}`),
  );
});

test('concurrent POSTs for the same person answer 409 busy on the second while the first is in flight', async () => {
  const gate = Promise.withResolvers<Array<string>>();
  submitAs.mockReturnValueOnce(gate.promise);

  const first = postAuthority(WALLET_A);

  await vi.waitFor(() => expect(submitAs).toHaveBeenCalledOnce(), { interval: 1 });

  // Same person via their licence while the first verification is still pending.
  const second = await postAuthority(WALLET_B, 'LICENSE-13108-0002', '1234');

  expect(second.status).toBe(409);
  expect(await errorOf(second)).toBe('busy');
  expect(submitAs).toHaveBeenCalledOnce();

  gate.resolve(['A'.repeat(64)]);
  expect((await first).status).toBe(200);

  const rows = await db.select().from(registerBinding);
  expect(rows).toMatchObject([{ address: WALLET_A, pendingUntil: null }]);
});

test('verifying the same person on a new wallet sends CredentialDelete for the old wallet before CredentialCreate', async () => {
  expect((await postAuthority(WALLET_A)).status).toBe(200);

  // Old wallet holds the issued credential on the ledger.
  credentials.set(WALLET_A, 'xrp.eco/jumin/v1/13108/mynumber/20230401');
  submitAs.mockClear();

  const moved = await postAuthority(WALLET_B);
  expect(moved.status).toBe(200);
  expect(await moved.json()).toMatchObject({
    accepted: false,
    issuer: ISSUER,
    replaced: WALLET_A,
  });

  expect(submitAs).toHaveBeenCalledOnce();
  const sentTxs = submitAs.mock.calls[0]![2];
  expect(sentTxs).toMatchObject([
    {
      Account: ISSUER,
      CredentialType: CREDENTIALS.JUMIN,
      Issuer: ISSUER,
      Subject: WALLET_A,
      TransactionType: 'CredentialDelete',
    },
    {
      Account: ISSUER,
      CredentialType: CREDENTIALS.JUMIN,
      Subject: WALLET_B,
      TransactionType: 'CredentialCreate',
    },
  ]);
  const rows = await db.select().from(registerBinding);
  expect(rows).toMatchObject([{ address: WALLET_B, pendingUntil: null }]);
});

test('non-timeout submit failure restores register_binding (deletes new binding and reverts replacement)', async () => {
  // First-time binding fails with a non-timeout error: the pending row is removed.
  submitAs.mockRejectedValueOnce(
    new ClientError({ message: 'tecNO_DST', reason: 'rippled_error' }),
  );
  const firstFail = await postAuthority(WALLET_A);
  expect(firstFail.status).toBe(500);
  expect(await db.select().from(registerBinding)).toEqual([]);

  // Bind WALLET_A cleanly, then fail when moving to WALLET_B: the row reverts to WALLET_A with no lock.
  expect((await postAuthority(WALLET_A)).status).toBe(200);
  submitAs.mockRejectedValueOnce(
    new ClientError({ message: 'tecINSUFFICIENT_RESERVE', reason: 'rippled_error' }),
  );

  const moveFail = await postAuthority(WALLET_B);
  expect(moveFail.status).toBe(500);
  expect(await db.select().from(registerBinding)).toMatchObject([
    { address: WALLET_A, pendingUntil: null },
  ]);
});

const counterIssue = async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-08T03:00:00Z'));

  const res = await app.request('/api/authority', {
    body: JSON.stringify({
      address: WALLET_A,
      birth: '1950-04-01',
      issuedOn: '2026-12-01',
      municipality: '13108',
      name: 'Sato Hanako',
      since: '2020-04-01',
    }),
    headers: { 'content-type': 'application/json' },
    method: 'PUT',
  });

  vi.useRealTimers();

  return res;
};

test('a counter issue records the staff member who checked the 住民票 and the transaction the ledger took', async () => {
  const res = await counterIssue();

  expect(res.status).toBe(200);
  expect(await db.select().from(staffAction)).toMatchObject([
    {
      action: 'residence',
      actorId: 'u-counter',
      hashes: [`${'F'.repeat(63)}0`],
      subject: WALLET_A,
    },
  ]);
});

// The credential is already on the ledger, so the resident still gets the answer.
test('a counter issue the ledger took is answered even when the staff log cannot be written', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await db.run(sql`ALTER TABLE staff_action RENAME TO staff_action_down`);

  try {
    const res = await counterIssue();

    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ hashes: [`${'F'.repeat(63)}0`] });
    expect(logged).toHaveBeenCalledWith('staff_action not recorded', expect.any(Error));
  } finally {
    await db.run(sql`ALTER TABLE staff_action_down RENAME TO staff_action`);
    logged.mockRestore();
  }
});

test('a signature from a different wallet or a tampered signature is rejected with 401 not_your_wallet', async () => {
  const wrongWallet = await postAuthority(WALLET_A, 'MYNUMBER-13108-0002', 'eco2026', WALLET_B_KEY);
  expect(wrongWallet.status).toBe(401);
  expect(await errorOf(wrongWallet)).toBe('not_your_wallet');

  const valid = await signedProof(WALLET_A_KEY);
  const tampered = await app.request('/api/authority', {
    body: JSON.stringify({
      address: WALLET_A,
      ...valid,
      document: 'MYNUMBER-13108-0002',
      pin: 'eco2026',
      signature: `${valid.signature.slice(0, -2)}${valid.signature.endsWith('00') ? '01' : '00'}`,
    }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
  expect(tampered.status).toBe(401);
  expect(await errorOf(tampered)).toBe('not_your_wallet');
  expect(submitAs).not.toHaveBeenCalled();
});
