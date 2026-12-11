import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { ClientError, type SubmitAndWaitResult } from 'xrp-dev/client';
import { decode, type TxJson, verifyTransaction } from 'xrp-dev/codec';
import { GET, POST } from '../../../routes/api/relief-cosign.ts';
import { COSIGNERS, cosignerAddresses } from '../../demo/keys.ts';
import { MOCK_HOUSEHOLDS, RELIEF_ISSUER } from '../../demo/scenario.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import type { SignerEntry } from '../../xrpl/keys.ts';
import { multisignFee } from '../../xrpl/multisig.ts';
import { cosignAs, createCosign, openCosigns, readCosign } from '../cosign.ts';
import { ELIGIBILITY_TYPE } from '../engine.ts';

const master = 'test seed for the three cosigners';

const { continueAfterCosign, ledgerReads, readSignerList, submitAndWait } = vi.hoisted(() => ({
  continueAfterCosign: vi.fn<typeof import('../cosign.ts').continueAfterCosign>(),
  // What the node's `ledger` answers in turn (then 7, the ledger the send landed in), and the order of what happened.
  ledgerReads: { answers: [] as Array<number>, order: [] as Array<string> },
  readSignerList: vi.fn<typeof import('../../xrpl/multisig.ts').readSignerList>(),
  submitAndWait: vi.fn<typeof import('xrp-dev/client').submitAndWait>(),
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: { RELIEF_DEMO_SEED: 'test seed for the three cosigners', XRPL_NETWORK: 'xrpl:testnet' },
}));

vi.mock('xrp-dev/client', async (original) => ({
  ...(await original<typeof import('xrp-dev/client')>()),
  submitAndWait,
}));

vi.mock('../../xrpl/multisig.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/multisig.ts')>()),
  readSignerList,
}));

vi.mock('../cosign.ts', async (original) => ({
  ...(await original<typeof import('../cosign.ts')>()),
  continueAfterCosign,
}));

vi.mock('../../xrpl/serverClient.ts', async () => {
  const { fakeLedger } = await import('../../test/fakes.ts');

  return {
    historyClient: () =>
      fakeLedger({
        ledger: () => {
          ledgerReads.order.push('ledger');

          return { ledger_index: ledgerReads.answers.shift() ?? 7 };
        },
      }).client,
  };
});

const credential: TxJson = {
  Account: RELIEF_ISSUER,
  CredentialType: ELIGIBILITY_TYPE,
  Fee: multisignFee('12', 2),
  LastLedgerSequence: 9_000_300,
  Sequence: 4_812_001,
  SigningPubKey: '',
  Subject: MOCK_HOUSEHOLDS[0].wallet,
  TransactionType: 'CredentialCreate',
};

type User = { emailVerified: boolean; id: string; role: string };

// SAFETY: the route reads only `c.get('user')` and the request URL from the context.
const appWith = (user: User | null) =>
  new Hono<{ Variables: { user: User | null } }>()
    .use(async (c, next) => {
      c.set('user', user);
      await next();
    })
    .get('/api/relief-cosign', partialFake<typeof GET, Handler>(GET))
    .post('/api/relief-cosign', partialFake<typeof POST, Handler>(POST));

const staffMember = (id: string): User => ({ emailVerified: true, id, role: 'staff' });

const approve = (staffId: string, id: string, signer?: SignerEntry) =>
  appWith(staffMember(staffId)).request('https://xrp.eco/api/relief-cosign', {
    body: JSON.stringify({ id, signer }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const requestBy = async (staffId: string) => {
  const created = await createCosign({
    account: RELIEF_ISSUER,
    createdBy: staffId,
    householdId: MOCK_HOUSEHOLDS[0].id,
    signer: cosignAs(master, COSIGNERS.server, credential),
    tx: credential,
  });

  if ('refused' in created) {
    throw new Error(created.refused);
  }

  return created.id;
};

beforeEach(() => {
  vi.clearAllMocks();
  ledgerReads.answers = [];
  ledgerReads.order = [];
  clearTables('relief_cosign');
  // The issuer's SignerList on the ledger: the three demo cosigners, 2 of 3.
  readSignerList.mockResolvedValue({
    quorum: 2,
    weights: new Map(cosignerAddresses(master).map((address) => [address, 1])),
  });
  // SAFETY: the route reads only the hash, the result code and the ledger of what submitAndWait returns.
  submitAndWait.mockResolvedValue(
    partialFake<
      { hash: string; transaction_result: string; tx: { ledger_index: number } },
      SubmitAndWaitResult
    >({
      hash: 'AB'.repeat(32),
      transaction_result: 'tesSUCCESS',
      tx: { ledger_index: 7 },
    }),
  );
  continueAfterCosign.mockResolvedValue({ alreadyIssued: true, hashes: ['CD'.repeat(32)] });
});

test('approving a request that does not exist is refused with 404 and nothing is sent', async () => {
  const res = await approve('u-baba', '00000000-0000-4000-8000-000000000000');

  expect(res.status).toBe(404);
  expect(await res.json()).toEqual({ error: 'cosign_not_found' });
  expect(submitAndWait).not.toHaveBeenCalled();
});

test('with no SignerList on the issuer, an approval is refused with no_signer_list and nothing is sent', async () => {
  readSignerList.mockResolvedValue(null);
  const id = await requestBy('u-akiyama');
  const res = await approve('u-baba', id);

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'no_signer_list' });
  expect(submitAndWait).not.toHaveBeenCalled();
});

test('the staff member who asked cannot be the second signer, and nothing is sent', async () => {
  const id = await requestBy('u-akiyama');
  const res = await approve('u-akiyama', id);

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'same_staff' });
  expect(submitAndWait).not.toHaveBeenCalled();
});

test('a different staff member’s approval sends one multisigned credential, then the household’s steps', async () => {
  const id = await requestBy('u-akiyama');
  const res = await approve('u-baba', id);

  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ hashes: ['AB'.repeat(32), 'CD'.repeat(32)], submitted: true });
  expect(await readCosign(id)).toMatchObject({ approvedBy: 'u-baba', createdBy: 'u-akiyama' });
  expect(submitAndWait).toHaveBeenCalledTimes(1);

  const blob = submitAndWait.mock.calls[0][1];
  const sent = decode(blob);

  expect(verifyTransaction(blob)).toBe(true);
  expect(sent.TransactionType).toBe('CredentialCreate');

  const signers = v.parse(
    v.array(v.object({ Signer: v.object({ Account: v.string() }) })),
    sent.Signers,
  );

  expect(signers).toHaveLength(2);
  expect(cosignerAddresses(master)).toEqual(
    expect.arrayContaining(signers.map((entry) => entry.Signer.Account)),
  );

  // Sent once: a second approval finds it done.
  const again = await approve('u-chiba', id);
  expect(await again.json()).toEqual({ error: 'cosign_submitted' });
});

// A node can answer `tx` as validated while its reads still show the ledger before. The household's step would then
// not find the credential and ask for it again instead of accepting it.
test('the household’s steps start only after the node reads the ledger the credential landed in', async () => {
  ledgerReads.answers = [6, 7];
  continueAfterCosign.mockImplementation(async () => {
    ledgerReads.order.push('household');

    return { alreadyIssued: true, hashes: [] };
  });

  const id = await requestBy('u-akiyama');
  await approve('u-baba', id);

  expect(ledgerReads.order).toEqual(['ledger', 'ledger', 'household']);
});

// The list names households and approving signs with a relief key, so both ways stop at the route.
test.each([
  ['signed out', null, 401],
  ['an ordinary account', { emailVerified: true, id: 'u-donor', role: 'user' }, 403],
] as const)('%s can neither list nor approve requests', async (_, user, status) => {
  const id = await requestBy('u-akiyama');
  const app = appWith(user);
  const list = await app.request('https://xrp.eco/api/relief-cosign');
  const post = await app.request('https://xrp.eco/api/relief-cosign', {
    body: JSON.stringify({ id }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

  expect([list.status, post.status]).toEqual([status, status]);
  expect(await list.text()).not.toContain(MOCK_HOUSEHOLDS[0].id);
  expect(submitAndWait).not.toHaveBeenCalled();
});

// docs/accounts.md: in production the reviewer signs on their own device and the server only carries the Signer.
test('a Signer made on another device counts in place of the server’s reviewer key', async () => {
  const id = await requestBy('u-akiyama');
  const res = await approve('u-baba', id, cosignAs(master, COSIGNERS.oracle, credential));

  expect(res.status).toBe(200);

  const sent = decode(submitAndWait.mock.calls[0][1]);
  const accounts = v
    .parse(v.array(v.object({ Signer: v.object({ Account: v.string() }) })), sent.Signers)
    .map((entry) => entry.Signer.Account);
  const [oracle, reviewer, server] = cosignerAddresses(master);

  expect(accounts).toEqual(expect.arrayContaining([oracle, server]));
  expect(accounts).not.toContain(reviewer);
});

test('a Signer over a different transaction is refused and nothing is sent', async () => {
  const id = await requestBy('u-akiyama');
  const other = cosignAs(master, COSIGNERS.oracle, { ...credential, Sequence: 4_812_002 });
  const res = await approve('u-baba', id, other);

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'bad_signature' });
  expect(submitAndWait).not.toHaveBeenCalled();
});

// docs/architecture.md: a request fixes the issuer's next Sequence and the fee at request time. When another issuer
// transaction took that Sequence (or the fee rose), the blob is dead; the request must not block the issuer forever.
test('a request the ledger refuses as signed is closed with cosign_stale, freeing the issuer for a new one', async () => {
  const id = await requestBy('u-akiyama');
  submitAndWait.mockRejectedValueOnce(
    new ClientError({
      message: 'tefPAST_SEQ: This sequence number has already passed.',
      reason: 'rejected',
    }),
  );

  const res = await approve('u-baba', id);

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'cosign_stale', result: 'tefPAST_SEQ' });
  expect(await openCosigns()).toEqual([]);
  expect(continueAfterCosign).not.toHaveBeenCalled();
  await expect(requestBy('u-akiyama')).resolves.toEqual(expect.any(String));
});

// A tec result is applied: it used the request's Sequence, so the same blob can never land again. Nothing was issued,
// so the request closes as failed, not as submitted.
test('a co-signed transaction the ledger applies with a tec result closes the request as failed and answers the failure', async () => {
  const id = await requestBy('u-akiyama');
  submitAndWait.mockResolvedValueOnce(
    partialFake<{ hash: string; transaction_result: string }, SubmitAndWaitResult>({
      hash: 'EF'.repeat(32),
      transaction_result: 'tecNO_TARGET',
    }),
  );

  const res = await approve('u-baba', id);

  expect(res.status).toBe(409);
  expect(await res.json()).toEqual({ error: 'tecNO_TARGET', hash: 'EF'.repeat(32) });
  expect(await readCosign(id)).toMatchObject({ submittedHash: null });
  expect(await openCosigns()).toEqual([]);
  expect(continueAfterCosign).not.toHaveBeenCalled();
  await expect(requestBy('u-akiyama')).resolves.toEqual(expect.any(String));
});
