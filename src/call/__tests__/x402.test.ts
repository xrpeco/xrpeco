import { expect, test } from 'vite-plus/test';
import { decode, encode, type TxJson } from 'xrp-dev/codec';
import type { PaymentRequirements } from 'xrp-dev/x402';
import { fakeLedger, testWallet } from '../../test/fakes.ts';
import { checkX402Payment, invoiceHash, ledgerFacilitator, X402_TESTNET } from '../x402.ts';

const payer = testWallet(5);
const shop = testWallet(6);

const requirements: PaymentRequirements = {
  amount: '100000',
  asset: 'XRP',
  extra: { invoiceId: 'inv-1' },
  maxTimeoutSeconds: 600,
  network: X402_TESTNET,
  payTo: shop.address,
  scheme: 'exact',
};

const wrap = (signedTxBlob: string, invoiceId = 'inv-1') =>
  btoa(JSON.stringify({ payload: { invoiceId, signedTxBlob } }));

const signed = (tx: TxJson) =>
  payer.sign({
    Account: payer.address,
    Amount: '100000',
    Destination: shop.address,
    Fee: '12',
    InvoiceID: invoiceHash('inv-1'),
    LastLedgerSequence: 1_000_000,
    Sequence: 1,
    TransactionType: 'Payment',
    ...tx,
  }).tx_blob;

const reason = (input: string, wanted = requirements) => {
  const check = checkX402Payment(input, wanted);

  return check.ok ? 'ok' : check.reason;
};

test('accepts an exact payment bound to the invoice', () => {
  expect(checkX402Payment(wrap(signed({})), requirements)).toMatchObject({
    ok: true,
    payer: payer.address,
  });
});

// Partial payments, SendMax, DeliverMin and Paths can each deliver less than the Amount the payment names.
test.each<[string, TxJson, string]>([
  ['a smaller amount', { Amount: '99999' }, 'wrong_amount'],
  ['the partial-payment flag', { Flags: 0x00_02_00_00 }, 'wrong_amount'],
  ['SendMax', { SendMax: '200000' }, 'wrong_amount'],
  ['DeliverMin', { DeliverMin: '50000' }, 'wrong_amount'],
  ['Paths', { Paths: [[{ account: shop.address }]] }, 'wrong_amount'],
  ['another payee', { Destination: payer.address }, 'wrong_destination'],
  ['a Delegate', { Delegate: shop.address }, 'wrong_destination'],
  ['an AccountTxnID', { AccountTxnID: 'AB'.repeat(32) }, 'wrong_destination'],
  ['a Fee under 10 drops', { Fee: '9' }, 'invalid_tx_bounds'],
  ['no LastLedgerSequence', { LastLedgerSequence: undefined }, 'invalid_tx_bounds'],
  ['another invoice hash', { InvoiceID: invoiceHash('inv-2') }, 'wrong_invoice'],
])('refuses a payment with %s', (_case, tx, expected) => {
  expect(reason(wrap(signed(tx)))).toBe(expected);
});

test('refuses a payment for another invoice id, an unreadable header and a non-XRP asset', () => {
  expect(reason(wrap(signed({}), 'inv-2'))).toBe('wrong_invoice');
  expect(reason('not base64 json')).toBe('unreadable');
  expect(reason(wrap(signed({})), { ...requirements, asset: 'USD' })).toBe('wrong_amount');
});

test('refuses a tampered signature and a blob that claims another key', () => {
  const tx = decode(signed({}));
  const signature = String(tx.TxnSignature);
  const flipped = `${signature.slice(0, -1)}${signature.endsWith('0') ? '1' : '0'}`;

  expect(reason(wrap(encode({ ...tx, TxnSignature: flipped })))).toBe('bad_signature');
  expect(reason(wrap(encode({ ...tx, SigningPubKey: shop.publicKey })))).toBe('bad_signature');
});

const settle = (handlers: Parameters<typeof fakeLedger>[0]) =>
  ledgerFacilitator(fakeLedger(handlers).client, X402_TESTNET).settle({
    paymentHeader: wrap(signed({})),
    paymentRequirements: requirements,
  });

test('settles a payment the ledger validates as tesSUCCESS', async () => {
  expect(
    await settle({
      ledger: () => ({ ledger_index: 100 }),
      submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
      tx: () => ({ meta: { TransactionResult: 'tesSUCCESS' }, validated: true }),
    }),
  ).toMatchObject({ network: X402_TESTNET, payer: payer.address, success: true });
});

test('does not settle a payment the ledger fails or the node refuses', async () => {
  expect(
    await settle({
      ledger: () => ({ ledger_index: 100 }),
      submit: () => ({ engine_result: 'tesSUCCESS', engine_result_message: '' }),
      tx: () => ({ meta: { TransactionResult: 'tecUNFUNDED_PAYMENT' }, validated: true }),
    }),
  ).toEqual({ errorReason: 'tecUNFUNDED_PAYMENT', success: false });
  expect(
    await settle({
      submit: () => ({ engine_result: 'temBAD_AMOUNT', engine_result_message: 'bad amount' }),
    }),
  ).toMatchObject({ errorReason: expect.stringContaining('temBAD_AMOUNT'), success: false });
});
