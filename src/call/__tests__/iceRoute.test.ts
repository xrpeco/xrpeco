import { type Handler, Hono } from 'hono';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import type { PaymentRequirements } from 'xrp-dev/x402';
import { GET } from '../../../routes/api/call/ice.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables } from '../../test/sqliteDb.ts';
import { decodeMppReceipt, HEADER_PAYMENT_RECEIPT, HEADER_WWW_AUTHENTICATE } from '../mpp.ts';
import { mppFetch } from '../mppClient.ts';
import { relayNeedsPayment } from '../relay.ts';
import { invoiceHash } from '../x402.ts';
const payer = testWallet(5);
const { ledger } = vi.hoisted(() => ({ ledger: { submitted: 0 } }));

// The shop's address, known before the route module (and its env) loads.
const { shopAddress } = await vi.hoisted(async () => {
  const { testWallet: wallet } = await import('../../test/fakes.ts');

  return { shopAddress: wallet(6).address };
});

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({
  env: {
    CF_REALTIME_TURN_API_TOKEN: 'token',
    CF_REALTIME_TURN_KEY_ID: 'key',
    ECO_CHALLENGE_SECRET: 'ice-route-test-secret',
    X402_PAY_TO: shopAddress,
    XRPL_NETWORK: 'xrpl:testnet',
  },
}));

vi.mock('../turnUsageStore.ts', () => ({ readStoredTurnUsage: async () => null }));

vi.mock('../../xrpl/serverClient.ts', async () => {
  const { fakeLedger: fake } = await import('../../test/fakes.ts');

  return {
    serverClient: () =>
      fake({
        account_info: () => ({ account_data: { Flags: 0, Sequence: 1 } }),
        fee: () => ({ drops: { open_ledger_fee: '12' } }),
        ledger: () => ({ ledger_index: 100 }),
        ledger_current: () => ({ ledger_current_index: 100 }),
        submit: () => {
          ledger.submitted += 1;

          return { engine_result: 'tesSUCCESS', engine_result_message: '' };
        },
        tx: () => ({
          ledger_index: 101,
          meta: { TransactionResult: 'tesSUCCESS', delivered_amount: '50000' },
          validated: true,
        }),
      }).client,
  };
});

// SAFETY: the route reads the query and the payment header and answers with plain data.
const app = new Hono().get('/api/call/ice', partialFake<typeof GET, Handler>(GET));
const URL_ = 'http://localhost/api/call/ice?mode=video&paid=1';

beforeEach(() => {
  clearTables('payment_invoice', 'payment_channel_mark');
  ledger.submitted = 0;
  vi.stubGlobal('fetch', async () =>
    Response.json({ iceServers: [{ credential: 'c', urls: 'turn:relay', username: 'u' }] }),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const paymentFor = (requirements: PaymentRequirements) => {
  const invoiceId = String((requirements.extra as { invoiceId: string }).invoiceId);
  const signedTxBlob = payer.sign({
    Account: payer.address,
    Amount: requirements.amount,
    Destination: requirements.payTo,
    Fee: '12',
    InvoiceID: invoiceHash(invoiceId),
    LastLedgerSequence: 1_000_000,
    Sequence: 1,
    TransactionType: 'Payment',
  }).tx_blob;

  return btoa(
    JSON.stringify({
      accepted: requirements,
      payload: { invoiceId, signedTxBlob },
      x402Version: 2,
    }),
  );
};

test('an unpaid request gets the 402 challenge without minting TURN credentials', async () => {
  const turn = vi.fn(async () => Response.json({ iceServers: [] }));
  vi.stubGlobal('fetch', turn);

  const challenge = await app.request(URL_);

  expect(challenge.status).toBe(402);
  expect(turn).not.toHaveBeenCalled();
});

// A paid video relay hands out TURN credentials only together with a settled payment, once per payment.
test('a paid relay settles the payment on the ledger before the credentials go out, and the same payment cannot be reused', async () => {
  const challenge = await app.request(URL_);

  expect(challenge.status).toBe(402);

  const { accepts } = (await challenge.json()) as { accepts: Array<PaymentRequirements> };
  const signature = paymentFor(accepts[0]!);

  const paid = await app.request(URL_, { headers: { 'PAYMENT-SIGNATURE': signature } });

  expect(paid.status).toBe(200);
  expect(ledger.submitted).toBe(1);
  expect(paid.headers.get('PAYMENT-RESPONSE')).not.toBeNull();
  expect(await paid.json()).toMatchObject({ relayEnabled: true, tier: 'x402-video-relay' });

  const again = await app.request(URL_, { headers: { 'PAYMENT-SIGNATURE': signature } });

  expect(again.status).not.toBe(200);
  expect(ledger.submitted).toBe(1);
});

test('the same paid relay endpoint also advertises and settles an MPP xrpl charge with replay protection', async () => {
  const { fakeLedger: fake } = await import('../../test/fakes.ts');
  const client = fake({
    account_info: () => ({ account_data: { Flags: 0, Sequence: 1 } }),
    fee: () => ({ drops: { open_ledger_fee: '12' } }),
    ledger: () => ({ ledger_index: 100 }),
    ledger_current: () => ({ ledger_current_index: 100 }),
  }).client;

  const initial = await app.request(URL_);
  expect(initial.status).toBe(402);
  expect(initial.headers.get(HEADER_WWW_AUTHENTICATE)).toMatch(/^Payment /);

  let sentAuth: string | null = null;
  const paid = await mppFetch(URL_, undefined, {
    account: payer.address,
    client,
    fetch: async (input, init) => {
      const auth = new Headers(init?.headers).get('Authorization');

      if (auth) {
        sentAuth = auth;
      }

      return app.request(String(input), init);
    },
    mode: 'pull',
    network: 'testnet',
    sign: (tx) => payer.sign(tx),
  });

  expect(paid.status).toBe(200);
  expect(ledger.submitted).toBe(1);
  const receipt = decodeMppReceipt(paid.headers.get(HEADER_PAYMENT_RECEIPT));
  expect(receipt).toMatchObject({ ledgerIndex: 101, method: 'xrpl', status: 'success' });
  expect(await paid.json()).toMatchObject({ relayEnabled: true, tier: 'x402-video-relay' });

  // Replaying the settled MPP credential fails with 402 REPLAY_DETECTED.
  const replay = await app.request(URL_, { headers: { Authorization: sentAuth! } });
  expect(replay.status).toBe(402);
  expect(await replay.json()).toMatchObject({ code: 'REPLAY_DETECTED' });
  expect(ledger.submitted).toBe(1);
});

test('two concurrent MPP requests with the same credential settle at most once', async () => {
  const { fakeLedger: fake } = await import('../../test/fakes.ts');
  const { parseWwwAuthenticate } = await import('../mpp.ts');
  const { payMppCharge } = await import('../mppClient.ts');
  const client = fake({
    account_info: () => ({ account_data: { Flags: 0, Sequence: 1 } }),
    fee: () => ({ drops: { open_ledger_fee: '12' } }),
    ledger: () => ({ ledger_index: 100 }),
    ledger_current: () => ({ ledger_current_index: 100 }),
  }).client;

  const initial = await app.request(URL_);
  const challenge = parseWwwAuthenticate(initial.headers.get(HEADER_WWW_AUTHENTICATE));
  expect(challenge).not.toBeNull();

  const auth = await payMppCharge(challenge!, {
    account: payer.address,
    client,
    mode: 'pull',
    network: 'testnet',
    sign: (tx) => payer.sign(tx),
  });

  const [first, second] = await Promise.all([
    app.request(URL_, { headers: { Authorization: auth } }),
    app.request(URL_, { headers: { Authorization: auth } }),
  ]);

  const statuses = [first.status, second.status].toSorted((a, b) => a - b);
  expect(statuses).toEqual([200, 402]);
  expect(ledger.submitted).toBe(1);

  const rejected = first.status === 402 ? first : second;
  expect(await rejected.json()).toMatchObject({ code: 'REPLAY_DETECTED' });
});

test.each([
  [
    'a video call that chips in is charged when the relay can be delivered',
    'video',
    '1',
    shopAddress,
    true,
    true,
  ],
  ['nothing is charged while the relay is not set up', 'video', '1', shopAddress, false, false],
  ['audio calls are never charged', 'audio', '1', shopAddress, true, false],
  ['unpaid requests are never charged', 'video', '0', shopAddress, true, false],
  ['networks without a payee are never charged', 'video', '1', null, true, false],
] as const)('relay payment policy: %s', (_name, mode, paid, payTo, relayConfigured, charged) => {
  expect(relayNeedsPayment({ mode, paid, payTo, relayConfigured })).toBe(charged);
});
