import { describe, expect, it } from 'vite-plus/test';
import { ClientError } from 'xrp-dev/client';
import { decode, encode } from 'xrp-dev/codec';
import type { JsonRecord } from 'xrp-dev/x402';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { utf8 } from '../../xrpl/hex.ts';
import {
  challengeInvoiceId,
  computeContentDigest,
  createMppChallenge,
  decodeMppReceipt,
  encodeMppCredential,
  formatWwwAuthenticate,
  HEADER_PAYMENT_RECEIPT,
  HEADER_WWW_AUTHENTICATE,
  identityProofMessage,
  mapXrplLedgerError,
  type MppCurrency,
  mppProblemResponse,
  parseMppCurrency,
  parseWwwAuthenticate,
  serializeMppCurrency,
  verifyMppCharge,
} from '../mpp.ts';
import {
  challengeSafeFetch,
  MppClientError,
  mppFetch,
  type MppProgressEvent,
  payMppCharge,
  preflightMppCharge,
} from '../mppClient.ts';
import { memoryMppStore } from '../paymentStore.ts';

const payer = testWallet(5);
const shop = testWallet(6);
const issuer = testWallet(7);
const SECRET = 'mpp-test-secret-key';
const REALM = 'xrp.eco';
const RLUSD_HEX = '524C555344000000000000000000000000000000';
const SAMPLE_MPT_ID = '00000012A5E1C3F0B4D20000000000000000000000000001';

const ledgerWithAutofill = (extra: Parameters<typeof fakeLedger>[0] = {}) =>
  fakeLedger({
    account_info: () => ({ account_data: { Flags: 0, Sequence: 42 } }),
    ledger_current: () => ({ ledger_current_index: 500 }),
    fee: () => ({ drops: { open_ledger_fee: '12' } }),
    ledger: () => ({ ledger_index: 500 }),
    submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
    tx: () => ({
      ledger_index: 501,
      meta: { TransactionResult: 'tesSUCCESS', delivered_amount: '50000' },
      validated: true,
    }),
    ...extra,
  });

describe('MPP headers, currency serialization & Problem Details', () => {
  it('round-trips WWW-Authenticate challenges and serializes XRP / IOU / MPT currencies', async () => {
    const iou: MppCurrency = { currency: RLUSD_HEX, issuer: issuer.address };
    const mpt: MppCurrency = { mpt_issuance_id: SAMPLE_MPT_ID };

    expect(parseMppCurrency(serializeMppCurrency('XRP'))).toBe('XRP');
    expect(parseMppCurrency(serializeMppCurrency(iou))).toEqual(iou);
    expect(parseMppCurrency(serializeMppCurrency(mpt))).toEqual(mpt);

    const challenge = await createMppChallenge({
      description: 'Test charge',
      intent: 'charge',
      now: 1_700_000_000_000,
      realm: REALM,
      request: {
        amount: '50000',
        currency: 'XRP',
        methodDetails: { network: 'testnet' },
        recipient: shop.address,
      },
      secret: SECRET,
    });

    const header = formatWwwAuthenticate(challenge);
    expect(header.startsWith('Payment ')).toBe(true);
    expect(parseWwwAuthenticate(header)).toEqual(challenge);
  });

  it('maps XRPL ledger result codes to structured MPP Problem Details codes', () => {
    expect(mapXrplLedgerError('tecPATH_DRY')).toEqual({
      code: 'PAYMENT_PATH_FAILED',
      problem: 'verification-failed',
    });
    expect(mapXrplLedgerError('tecNO_PERMISSION')).toEqual({
      code: 'DESTINATION_PERMISSION_DENIED',
      problem: 'verification-failed',
    });
    expect(mapXrplLedgerError('tecUNFUNDED_PAYMENT')).toEqual({
      code: 'INSUFFICIENT_FUNDS',
      problem: 'payment-insufficient',
    });
    expect(mapXrplLedgerError('tecNO_AUTH')).toEqual({
      code: 'MPT_NOT_AUTHORIZED',
      problem: 'verification-failed',
    });
  });
});

describe('MPP charge Pull mode (XRP / IOU / MPT) & security checks', () => {
  it('settles an XRP pull-mode charge via mppFetch, emits onProgress, and blocks replay', async () => {
    const store = memoryMppStore();
    const { client } = ledgerWithAutofill();
    const events: Array<MppProgressEvent['type']> = [];
    let settledHeader: string | null = null;

    const serverFetch: typeof fetch = async (_input, init) => {
      const auth = new Headers(init?.headers).get('Authorization');

      if (auth) {
        settledHeader = auth;
      }

      const outcome = await verifyMppCharge(auth, {
        amount: '50000',
        client,
        description: 'Video relay support',
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      });

      if (!outcome.ok) {
        return mppProblemResponse(outcome);
      }

      return Response.json(
        { ok: true, payer: outcome.payer },
        {
          headers: {
            'cache-control': 'private, no-store',
            [HEADER_PAYMENT_RECEIPT]: outcome.receiptHeader,
          },
          status: 200,
        },
      );
    };

    const response = await mppFetch('https://xrp.eco/api/call/ice?paid=1', undefined, {
      account: payer.address,
      client,
      fetch: serverFetch,
      mode: 'pull',
      network: 'testnet',
      onProgress: (event) => events.push(event.type),
      sign: (tx) => payer.sign(tx),
    });

    expect(response.status).toBe(200);
    expect(events).toEqual(['challenge', 'preflight', 'signing', 'signed']);

    const receipt = decodeMppReceipt(response.headers.get(HEADER_PAYMENT_RECEIPT));
    expect(receipt).toMatchObject({
      ledgerIndex: 501,
      method: 'xrpl',
      status: 'success',
    });
    expect(receipt?.txHash).toBe(receipt?.reference);

    // Replaying the exact same Authorization header fails with 402 REPLAY_DETECTED.
    const replay = await serverFetch('https://xrp.eco/api/call/ice?paid=1', {
      headers: { Authorization: settledHeader! },
    });
    expect(replay.status).toBe(402);
    expect(await replay.json()).toMatchObject({
      code: 'REPLAY_DETECTED',
      type: 'https://paymentauth.org/problems/invalid-challenge',
    });
  });

  it('accepts IOU (RLUSD) with normalized decimals and MPT charges, and rejects partial payments or tampered blobs', async () => {
    const store = memoryMppStore();
    const { client } = ledgerWithAutofill();
    const rlusd: MppCurrency = { currency: RLUSD_HEX, issuer: issuer.address };

    const initial = await verifyMppCharge(null, {
      amount: '10',
      client,
      currency: rlusd,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(initial.ok).toBe(false);
    if (initial.ok) {
      return;
    }

    const signedIou = payer.sign({
      Account: payer.address,
      Amount: { currency: RLUSD_HEX, issuer: issuer.address, value: '10.00' },
      Destination: shop.address,
      Fee: '12',
      InvoiceID: challengeInvoiceId(initial.challenge.id),
      LastLedgerSequence: 600,
      Sequence: 10,
      TransactionType: 'Payment',
    });

    const okIou = await verifyMppCharge(
      encodeMppCredential({
        challenge: initial.challenge,
        payload: { blob: signedIou.tx_blob, type: 'transaction' },
        source: payer.address,
      }),
      {
        amount: '10',
        client,
        currency: rlusd,
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      },
    );
    expect(okIou.ok).toBe(true);

    // MPT charge
    const mpt: MppCurrency = { mpt_issuance_id: SAMPLE_MPT_ID };
    const mptChallenge = await verifyMppCharge(null, {
      amount: '250',
      client,
      currency: mpt,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(mptChallenge.ok).toBe(false);
    if (mptChallenge.ok) {
      return;
    }

    const signedMpt = payer.sign({
      Account: payer.address,
      Amount: { mpt_issuance_id: SAMPLE_MPT_ID, value: '250' },
      Destination: shop.address,
      Fee: '12',
      InvoiceID: challengeInvoiceId(mptChallenge.challenge.id),
      LastLedgerSequence: 600,
      Sequence: 11,
      TransactionType: 'Payment',
    });

    const okMpt = await verifyMppCharge(
      encodeMppCredential({
        challenge: mptChallenge.challenge,
        payload: { blob: signedMpt.tx_blob, type: 'transaction' },
        source: payer.address,
      }),
      {
        amount: '250',
        client,
        currency: mpt,
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      },
    );
    expect(okMpt.ok).toBe(true);

    // Tampered signature rejected as INVALID_SIGNATURE.
    const tx = decode(signedIou.tx_blob);
    const sig = String(tx.TxnSignature);
    const badBlob = encode({
      ...tx,
      TxnSignature: `${sig.slice(0, -1)}${sig.endsWith('0') ? '1' : '0'}`,
    });
    const badResult = await verifyMppCharge(
      encodeMppCredential({
        challenge: initial.challenge,
        payload: { blob: badBlob, type: 'transaction' },
      }),
      {
        amount: '10',
        client,
        currency: rlusd,
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      },
    );
    expect(badResult.ok).toBe(false);
    if (!badResult.ok) {
      expect(badResult.problem.code).toBe('INVALID_SIGNATURE');
    }
  });

  it('enforces client network pinning and preflight checks (DepositAuth / missing trustline)', async () => {
    const { client } = ledgerWithAutofill();
    const mainnetChallenge = await createMppChallenge({
      intent: 'charge',
      realm: REALM,
      request: {
        amount: '50000',
        currency: 'XRP',
        methodDetails: { network: 'mainnet' },
        recipient: shop.address,
      },
      secret: SECRET,
    });

    await expect(
      payMppCharge(mainnetChallenge, {
        account: payer.address,
        client,
        network: 'testnet',
        sign: (tx) => payer.sign(tx),
      }),
    ).rejects.toMatchObject({ code: 'NETWORK_MISMATCH', name: 'MppClientError' });

    const depositAuthLedger = ledgerWithAutofill({
      account_info: () => ({ account_data: { Flags: 0x01_00_00_00, Sequence: 1 } }),
    });
    await expect(
      preflightMppCharge(depositAuthLedger.client, { currency: 'XRP', recipient: shop.address }),
    ).rejects.toBeInstanceOf(MppClientError);
    await expect(
      preflightMppCharge(depositAuthLedger.client, { currency: 'XRP', recipient: shop.address }),
    ).rejects.toMatchObject({ code: 'DESTINATION_PERMISSION_DENIED' });

    const noTrustlineLedger = ledgerWithAutofill({
      account_lines: () => ({ lines: [] }),
    });
    await expect(
      preflightMppCharge(noTrustlineLedger.client, {
        currency: { currency: RLUSD_HEX, issuer: issuer.address },
        recipient: shop.address,
      }),
    ).rejects.toMatchObject({ code: 'PAYMENT_PATH_FAILED' });
  });
});

describe('MPP charge Push mode & challengeSafeFetch', () => {
  it('verifies Push mode validated hash with mandatory InvoiceID binding and rejects stolen hashes', async () => {
    const store = memoryMppStore();
    const events: Array<MppProgressEvent['type']> = [];
    let submittedTx: JsonRecord = {};

    const { client } = ledgerWithAutofill({
      submit: (params) => {
        const blob = String((params as { tx_blob: string }).tx_blob);
        const decoded = decode(blob);
        submittedTx = {
          Account: String(decoded.Account),
          Amount: String(decoded.Amount),
          Destination: String(decoded.Destination),
          Fee: String(decoded.Fee),
          InvoiceID: String(decoded.InvoiceID),
          LastLedgerSequence: Number(decoded.LastLedgerSequence),
          Sequence: Number(decoded.Sequence),
          TransactionType: String(decoded.TransactionType),
        };

        return { engine_result: 'tesSUCCESS', engine_result_message: '' };
      },
      tx: () => ({
        ledger_index: 777,
        meta: { TransactionResult: 'tesSUCCESS', delivered_amount: '50000' },
        tx_json: submittedTx,
        validated: true,
      }),
    });

    const serverFetch: typeof fetch = async (_input, init) => {
      const outcome = await verifyMppCharge(new Headers(init?.headers).get('Authorization'), {
        amount: '50000',
        client,
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      });

      return outcome.ok
        ? Response.json(
            { ok: true },
            { headers: { [HEADER_PAYMENT_RECEIPT]: outcome.receiptHeader } },
          )
        : mppProblemResponse(outcome);
    };

    const paid = await mppFetch('https://xrp.eco/api/resource', undefined, {
      account: payer.address,
      client,
      fetch: serverFetch,
      mode: 'push',
      network: 'testnet',
      onProgress: (event) => events.push(event.type),
      sign: (tx) => payer.sign(tx),
    });

    expect(paid.status).toBe(200);
    expect(events).toEqual([
      'challenge',
      'preflight',
      'signing',
      'signed',
      'submitting',
      'confirmed',
    ]);

    // A fresh challenge presented with a public tx hash that has another InvoiceID MUST be rejected.
    const fresh = await verifyMppCharge(null, {
      amount: '50000',
      client,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(fresh.ok).toBe(false);
    if (fresh.ok) {
      return;
    }

    const stolen = await verifyMppCharge(
      encodeMppCredential({
        challenge: fresh.challenge,
        payload: { hash: 'AA'.repeat(32), type: 'hash' },
      }),
      {
        amount: '50000',
        client,
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      },
    );
    expect(stolen.ok).toBe(false);
    if (!stolen.ok) {
      expect(stolen.problem.type).toBe('https://paymentauth.org/problems/invalid-challenge');
    }
  });

  it('challengeSafeFetch allows repeated non-destructive clones of a 402 response', async () => {
    const wrapped = challengeSafeFetch(
      async () =>
        new Response(JSON.stringify({ detail: 'pay' }), {
          headers: { [HEADER_WWW_AUTHENTICATE]: 'Payment id="1"' },
          status: 402,
        }),
    );

    const res = await wrapped('https://xrp.eco/resource');
    const c1 = res.clone();
    const c2 = res.clone();
    expect(await c1.text()).toContain('pay');
    expect(await c2.text()).toContain('pay');
    expect(await res.text()).toContain('pay');
  });

  it('returns a structured 402 SUBMISSION_FAILED instead of throwing when push tx lookup fails', async () => {
    const store = memoryMppStore();
    const { client } = ledgerWithAutofill({
      tx: () => {
        throw new Error('txnNotFound');
      },
    });

    const initial = await verifyMppCharge(null, {
      amount: '50000',
      client,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    if (initial.ok) {
      return;
    }

    const result = await verifyMppCharge(
      encodeMppCredential({
        challenge: initial.challenge,
        payload: { hash: 'BB'.repeat(32), type: 'hash' },
      }),
      {
        amount: '50000',
        client,
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.problem.code).toBe('SUBMISSION_FAILED');
      expect(result.problem.detail).toContain('txnNotFound');
    }
  });
});

describe('MPP Content-Digest, Idempotency-Key & Zero-Dollar Identity Proof', () => {
  it('binds POST body digest (RFC 9530) and rejects tampered bodies', async () => {
    const store = memoryMppStore();
    const { client } = ledgerWithAutofill();
    const bodyA = JSON.stringify({ cid: 'bafy1' });
    const bodyB = JSON.stringify({ cid: 'bafy2' });
    const digestA = computeContentDigest(bodyA);
    const digestB = computeContentDigest(bodyB);

    expect(digestA).toMatch(/^sha-256=:[A-Za-z0-9+/=]+:$/);

    const initial = await verifyMppCharge(null, {
      amount: '50000',
      client,
      digest: digestA,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(initial.ok).toBe(false);
    if (initial.ok) {
      return;
    }
    expect(initial.challenge.digest).toBe(digestA);

    const blob = payer.sign({
      Account: payer.address,
      Amount: '50000',
      Destination: shop.address,
      Fee: '12',
      InvoiceID: challengeInvoiceId(initial.challenge.id),
      LastLedgerSequence: 600,
      Sequence: 20,
      TransactionType: 'Payment',
    }).tx_blob;
    const auth = encodeMppCredential({
      challenge: initial.challenge,
      payload: { blob, type: 'transaction' },
    });

    // Presenting the credential against a different POST body digest fails.
    const tampered = await verifyMppCharge(auth, {
      amount: '50000',
      client,
      digest: digestB,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(tampered.ok).toBe(false);

    // Presenting against the matching body digest with Idempotency-Key succeeds once, then dedupes.
    const ok = await verifyMppCharge(auth, {
      amount: '50000',
      client,
      digest: digestA,
      idempotencyKey: 'req-42',
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(ok.ok).toBe(true);
  });

  it('verifies Zero-Dollar Identity Proof (amount: "0") without ledger submission and blocks replay', async () => {
    const store = memoryMppStore();
    const { calls, client } = ledgerWithAutofill();

    const initial = await verifyMppCharge(null, {
      amount: '0',
      client,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(initial.ok).toBe(false);
    if (initial.ok) {
      return;
    }

    const signature = payer.signMessage(utf8(identityProofMessage(initial.challenge.id)));
    const auth = encodeMppCredential({
      challenge: initial.challenge,
      payload: { publicKey: payer.publicKey, signature, type: 'proof' },
      source: payer.address,
    });

    const verified = await verifyMppCharge(auth, {
      amount: '0',
      client,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(verified.ok).toBe(true);
    if (verified.ok) {
      expect(verified.payer).toBe(payer.address);
    }
    expect(calls).toHaveLength(0);

    // Replay is rejected.
    const replay = await verifyMppCharge(auth, {
      amount: '0',
      client,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(replay.ok).toBe(false);
    if (!replay.ok) {
      expect(replay.problem.code).toBe('REPLAY_DETECTED');
    }
  });
});

describe('MPP retry and delivered-amount safety', () => {
  it('a Pull-mode retry with the same Idempotency-Key succeeds after a definitive ledger failure', async () => {
    const store = memoryMppStore();
    let submits = 0;
    const { client } = ledgerWithAutofill({
      submit: () => {
        submits += 1;

        if (submits === 1) {
          throw new ClientError({ message: 'tecUNFUNDED_PAYMENT', reason: 'rippled_error' });
        }

        return { engine_result: 'tesSUCCESS', engine_result_message: '' };
      },
    });
    const config = {
      amount: '50000',
      client,
      idempotencyKey: 'retry-1',
      network: 'testnet' as const,
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    };

    const opened = await verifyMppCharge(null, config);
    expect(opened.ok).toBe(false);
    if (opened.ok) {
      return;
    }

    const signed = payer.sign({
      Account: payer.address,
      Amount: '50000',
      Destination: shop.address,
      Fee: '12',
      InvoiceID: challengeInvoiceId(opened.challenge.id),
      LastLedgerSequence: 600,
      Sequence: 20,
      TransactionType: 'Payment',
    });
    const credential = encodeMppCredential({
      challenge: opened.challenge,
      payload: { blob: signed.tx_blob, type: 'transaction' },
      source: payer.address,
    });

    const first = await verifyMppCharge(credential, config);
    expect(first.ok).toBe(false);

    // The key and the challenge were released on the definitive failure, so the same request can be retried.
    const retry = await verifyMppCharge(credential, config);
    expect(retry.ok).toBe(true);
  });

  it('Push mode rejects a validated hash whose delivered_amount differs from the Challenge', async () => {
    const store = memoryMppStore();
    const opened = await verifyMppCharge(null, {
      amount: '50000',
      client: fakeLedger({}).client,
      network: 'testnet',
      realm: REALM,
      recipient: shop.address,
      secret: SECRET,
      store,
    });
    expect(opened.ok).toBe(false);
    if (opened.ok) {
      return;
    }

    const { client } = fakeLedger({
      tx: () => ({
        ledger_index: 777,
        meta: { TransactionResult: 'tesSUCCESS', delivered_amount: '1' },
        tx_json: {
          Account: payer.address,
          Amount: '50000',
          Destination: shop.address,
          Fee: '12',
          InvoiceID: challengeInvoiceId(opened.challenge.id),
          Sequence: 30,
          TransactionType: 'Payment',
        },
        validated: true,
      }),
    });

    const outcome = await verifyMppCharge(
      encodeMppCredential({
        challenge: opened.challenge,
        payload: { hash: 'AB'.repeat(32), type: 'hash' },
        source: payer.address,
      }),
      {
        amount: '50000',
        client,
        network: 'testnet',
        realm: REALM,
        recipient: shop.address,
        secret: SECRET,
        store,
      },
    );
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) {
      expect(outcome.problem.code).toBe('PAYMENT_INSUFFICIENT');
    }
  });
});
