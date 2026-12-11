import { type Handler, Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { createChallenge, loginMessage } from 'xrp-dev/auth';
import { campaign, campaignUpdate, ledgerFlow, serverSigning } from '../../../db/schema.ts';
import { POST } from '../../../routes/api/senbazuru.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db, seedUser } from '../../test/sqliteDb.ts';
import { ECO_APP } from '../../xrpl/app.ts';
import { utf8 } from '../../xrpl/hex.ts';
import { proofName } from '../proofName.ts';

const ORIGIN = 'http://localhost';
const CHALLENGE_SECRET = 'test-senbazuru-challenge-secret';
const boxWallet = testWallet(3);
const strangerWallet = testWallet(4);
const box = boxWallet.address;
const payout = 'A'.repeat(64);

type Payout = { account: string; result: string; validated: boolean };

// What a ledger node answers for the cited payout (the verifier holds no crane for the box yet), and how many times the
// route signed.
type LedgerFake = { gate: Promise<void>; payout: Payout | null; signed: number };

const { ledger } = vi.hoisted(() => {
  const state: LedgerFake = { gate: Promise.resolve(), payout: null, signed: 0 };

  return { ledger: state };
});

const client = {
  request: async (method: string) => {
    if (method === 'account_info') {
      return { account_data: { Flags: 0 } };
    }

    if (method === 'ledger_entry') {
      throw new Error('entryNotFound');
    }

    if (method === 'tx' && ledger.payout) {
      return {
        Account: ledger.payout.account,
        meta: { TransactionResult: ledger.payout.result },
        validated: ledger.payout.validated,
      };
    }

    throw new Error('txnNotFound');
  },
};

vi.mock('../../xrpl/serverClient.ts', () => ({
  historyClient: () => client,
  serverClient: () => client,
}));

vi.mock('../../xrpl/send.ts', () => ({
  signAndSubmitAll: async () => {
    ledger.signed += 1;
    // The test holds this open so a second request arrives while this one still holds the reservation.
    await ledger.gate;

    return [{ hash: 'B'.repeat(64) }];
  },
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const env = vi.hoisted(() => ({
  ECO_CHALLENGE_SECRET: 'test-senbazuru-challenge-secret',
  XRPL_NETWORK: 'xrpl:testnet',
  XRPL_VERIFIER_SEED: '',
}));

vi.mock('void/env', async () => {
  const { entropyToSeed } = await import('xrp-dev/wallet');

  env.XRPL_VERIFIER_SEED = entropyToSeed(new Uint8Array(16).fill(9), 'ed25519');

  return { env };
});

// SAFETY: the route reads only the request body and answers with plain data.
const app = new Hono().post('/api/senbazuru', partialFake<typeof POST, Handler>(POST));

const signedBody = async (
  signer = boxWallet,
  {
    campaignId = 'c1',
    name = proofName('senbazuru', campaignId),
  }: { campaignId?: string; name?: string } = {},
) => {
  const challenge = await createChallenge(CHALLENGE_SECRET, { app: ECO_APP, origin: ORIGIN });
  const message = loginMessage({ app: ECO_APP, challenge, name, origin: ORIGIN });

  return {
    campaign: campaignId,
    challenge,
    publicKey: signer.publicKey,
    signature: signer.signMessage(utf8(message)),
  };
};

const ask = async (body?: {
  campaign: string;
  challenge?: string;
  publicKey?: string;
  signature?: string;
}) =>
  app.request(`${ORIGIN}/api/senbazuru`, {
    body: JSON.stringify(body ?? (await signedBody())),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });

const flow = (n: number, direction: 'in' | 'out', counterparty: string, hash: string) => ({
  campaignId: 'c1',
  closedAt: 5000,
  counterparty,
  direction,
  drops: 1_000_000,
  hash,
  id: `c1:${n}`,
  ledger: n,
});

beforeEach(async () => {
  clearTables('campaign', 'campaign_update', 'used_challenge', 'ledger_flow', 'server_signing');
  await seedUser('organizer');
  ledger.payout = { account: box, result: 'tesSUCCESS', validated: true };
  ledger.signed = 0;
  ledger.gate = Promise.resolve();

  await db.insert(campaign).values({
    account: box,
    condition: 'C',
    createdAt: new Date(1000),
    fulfillment: 'F',
    id: 'c1',
    kind: 'SONAE',
    ownerId: 'organizer',
    title: 'box',
  });
  await db
    .insert(ledgerFlow)
    .values([
      flow(1, 'in', 'rDonorOne', 'C'.repeat(64)),
      flow(2, 'in', 'rDonorTwo', 'D'.repeat(64)),
      flow(3, 'out', 'rShop', payout),
    ]);
});

const report = (txHashes: Array<string>) =>
  db
    .insert(campaignUpdate)
    .values({ body: 'spent', campaignId: 'c1', createdAt: new Date(6000), txHashes });

test('senbazuru: POST without the box signature is refused (400 missing proof, 403 wrong signer or action)', async () => {
  await report([payout]);

  const missingProof = await ask({ campaign: 'c1' });
  expect(missingProof.status).toBe(400);

  const wrongSigner = await ask(await signedBody(strangerWallet));
  expect(wrongSigner.status).toBe(403);
  expect(await wrongSigner.json()).toEqual({ error: 'not_box_owner' });

  const wrongAction = await ask(await signedBody(boxWallet, { name: proofName('drill', 'c1') }));
  expect(wrongAction.status).toBe(403);
  expect(await wrongAction.json()).toEqual({ error: 'not_box_owner' });

  expect(ledger.signed).toBe(0);
});

test('senbazuru: a box with no spending report gets no crane', async () => {
  const res = await ask();

  expect(res.status).toBe(409);
  expect(ledger.signed).toBe(0);
});

test('senbazuru: a report citing a payout the ledger does not confirm gets no crane', async () => {
  await report([payout]);

  for (const answer of [
    null,
    { account: box, result: 'tesSUCCESS', validated: false },
    { account: box, result: 'tecUNFUNDED_PAYMENT', validated: true },
    { account: 'rSomeoneElse', result: 'tesSUCCESS', validated: true },
  ]) {
    ledger.payout = answer;

    expect((await ask()).status).toBe(409);
  }

  expect(ledger.signed).toBe(0);
});

// A drop paid from the box to anyone would otherwise earn the thank-you and mark every donor's stamp as reported.
test('senbazuru: a report citing only a payout under one XRP gets no crane', async () => {
  const dust = 'E'.repeat(64);

  await db.insert(ledgerFlow).values({ ...flow(4, 'out', 'rSpare', dust), drops: 1 });
  await report([dust]);

  expect((await ask()).status).toBe(409);
  expect(ledger.signed).toBe(0);
});

test('senbazuru: a verified report is signed once, counting each donor once, even when asked twice at once', async () => {
  await report([payout]);

  const gate = Promise.withResolvers<void>();

  ledger.gate = gate.promise;

  const first = ask();

  await vi.waitFor(() => expect(ledger.signed).toBe(1), { interval: 1 });

  const second = await ask();

  gate.resolve();

  const answers = [await first, second];

  expect(answers.map((res) => res.status).toSorted((a, b) => a - b)).toEqual([200, 409]);
  expect(ledger.signed).toBe(1);

  const ok = await answers.find((res) => res.status === 200)?.json();

  expect(ok).toMatchObject({ hash: 'B'.repeat(64), report: { donors: 2, tx: payout } });

  // Asking again after it was issued signs nothing, even before the ledger shows the crane.
  expect((await ask()).status).toBe(409);
  expect(ledger.signed).toBe(1);
});

// An issued crane the box never accepted is deleted by the hourly verifier sweep; the box can then ask again.
test('senbazuru: once the last signing is old and the ledger holds no crane, the box can receive one again', async () => {
  await report([payout]);

  expect((await ask()).status).toBe(200);

  await db.update(serverSigning).set({ startedAt: new Date(Date.now() - 60 * 60_000) });

  expect((await ask()).status).toBe(200);
  expect(ledger.signed).toBe(2);
});

test('on any network but testnet nothing is read or signed and the answer is 403', async () => {
  env.XRPL_NETWORK = 'xrpl:mainnet';

  try {
    const res = await ask();

    expect(res.status).toBe(403);
    expect(ledger.signed).toBe(0);
  } finally {
    env.XRPL_NETWORK = 'xrpl:testnet';
  }
});
