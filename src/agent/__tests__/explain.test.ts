import { expect, test } from 'vite-plus/test';
import escrowCancel from '../../xrpl/__tests__/fixtures/escrow-cancel.json';
import escrowFinish from '../../xrpl/__tests__/fixtures/escrow-finish.json';
import { escrowMove, RLUSD_CURRENCY } from '../../xrpl/escrow.ts';
import { hexUtf8 } from '../../xrpl/hex.ts';
import { messageMemo } from '../../xrpl/ledger.ts';
import { GIFT_PURPOSE, memo, XRPECO_SOURCE_TAG } from '../../xrpl/meaning.ts';
import { rlusdIssuer } from '../../xrpl/rlusd.ts';
import { explainTx, txHashFrom } from '../explain.ts';

const hash = 'A'.repeat(64);
const box = 'rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH';
const donor = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';

const memoOf = (type: string, data: string) => ({
  Memo: { MemoData: data, MemoFormat: hexUtf8('text/plain'), MemoType: hexUtf8(type) },
});

// Every kind meaning.ts writes (its MemoKind): a kind left out of explain.ts reads as "unknown kind".
test.each([
  'bonus',
  'control',
  'gift',
  'match',
  'payout',
  'release',
  'relief',
  'return',
  'sonae',
  'void',
  'voucher-fund',
] as const)('explain: an xrp.eco/%s memo is a kind it knows', (kind) => {
  const { what } = explainTx({
    Account: donor,
    Memos: [memo(kind, {})],
    TransactionType: 'Payment',
  });

  expect(what).not.toContain('unknown kind');
});

test('explain: a gift/v1 payment names its purpose, amount, grounds and the xrp.eco SourceTag', () => {
  const explained = explainTx({
    Account: donor,
    Amount: '5000000',
    Destination: box,
    DestinationTag: GIFT_PURPOSE.shienkin,
    Memos: [memo('gift', { box: 'b1', message: 'がんばって' })],
    SourceTag: XRPECO_SOURCE_TAG,
    TransactionType: 'Payment',
  });

  expect(explained).toMatchObject({
    amount: '5 XRP',
    basis: [{ data: { box: 'b1', message: 'がんばって' }, kind: 'gift', version: 1 }],
    from: donor,
    kind: 'gift',
    legacy: false,
    to: box,
    xrpEcoSourceTag: true,
  });

  expect(explained.purpose).toContain('支援金');
});

test('explain: the older xrp.eco/msg gift note is read and marked legacy, with no purpose claimed', () => {
  const explained = explainTx({
    Account: donor,
    Amount: '1000000',
    Destination: box,
    Memos: [messageMemo('ありがとう')],
    TransactionType: 'Payment',
  });

  expect(explained).toMatchObject({
    basis: [{ data: 'ありがとう', kind: 'msg', version: null }],
    kind: 'msg',
    legacy: true,
    xrpEcoSourceTag: false,
  });

  expect(explained.purpose).toContain('general');
});

test('explain: the older xrp.eco/redeem payout carries the voucher hash itself', () => {
  const explained = explainTx({
    Account: box,
    Amount: '2000000',
    Destination: donor,
    Memos: [memoOf('xrp.eco/redeem', 'ab'.repeat(32))],
    TransactionType: 'Payment',
  });

  expect(explained).toMatchObject({ kind: 'redeem', legacy: true });
  expect(explained.basis[0].data).toBe('AB'.repeat(32));
});

test('explain: the older kigan AccountSet is read as the box’s 満願 record', () => {
  const explained = explainTx({
    Account: box,
    Memos: [
      memoOf('xrp.eco/kigan', hexUtf8(JSON.stringify({ campaign: 'b1', count: 1000, v: 1 }))),
    ],
    TransactionType: 'AccountSet',
  });

  expect(explained).toMatchObject({
    basis: [{ data: { campaign: 'b1', count: 1000 }, kind: 'kigan' }],
    legacy: true,
    type: 'AccountSet',
  });

  expect(explained.what).toContain('満願');
});

test('explain: a sonae EscrowCreate is a 備え pledge', () => {
  const pledge = explainTx({
    Account: donor,
    Amount: '9000000',
    Memos: [memo('sonae', { campaign: 'b2', prefecture: '熊本県' })],
    TransactionType: 'EscrowCreate',
  });

  expect(pledge.what).toContain('備え');
});

test('explain: a match EscrowFinish names the gifts it releases for, and the box that held it', () => {
  const matched = explainTx({
    Account: donor,
    Memos: [memo('match', { gifts: [hash] })],
    Owner: box,
    TransactionType: 'EscrowFinish',
  });

  expect(matched).toMatchObject({
    basis: [{ data: { gifts: [hash] }, kind: 'match', version: 1 }],
    owner: box,
  });
});

test('explain: without an xrp.eco memo the transaction type says what it is; foreign memos are ignored', () => {
  const explained = explainTx({
    Account: donor,
    Memos: [memoOf('example.com/other', hexUtf8('hello'))],
    TransactionType: 'TicketCreate',
  });

  expect(explained).toMatchObject({ basis: [], kind: null, legacy: false });
  expect(explained.what).toContain('Ticket');
});

test('explain: memo text from the sender is cut short before it reaches the model', () => {
  const explained = explainTx({
    Account: donor,
    Memos: [memo('gift', { message: 'x'.repeat(900) })],
    TransactionType: 'Payment',
  });

  expect(explained.basis[0].data).toEqual({ message: 'x'.repeat(160) });
});

test('explain: a hash is taken from a bare hash or from a receipt or explorer link', () => {
  expect(txHashFrom(hash.toLowerCase())).toBe(hash);
  expect(txHashFrom(`https://xrp.eco/tx/${hash}`)).toBe(hash);
  expect(txHashFrom(`https://testnet.xrpl.org/transactions/${hash}?x=1`)).toBe(hash);
  expect(txHashFrom('not a hash')).toBeNull();
});

test('explain: an eligibility credential is named whether plain or issued for one disaster', () => {
  const issuer = 'rn1PjNo4nyiANXGUxKvtntfjkDtQoL232y';

  const named = (type: string) =>
    explainTx({
      Account: issuer,
      CredentialType: hexUtf8(type),
      TransactionType: 'CredentialCreate',
    }).credential;

  expect(named('ECO_RISAI')).toBe('ECO_RISAI');
  expect(named('ECO_RISAI_JMA-2026-TOKYO-BAY-M71')).toBe('ECO_RISAI_JMA-2026-TOKYO-BAY-M71');
  expect(named('ECO_RISAI_<script>')).toBeNull();
});

test('explain: a match EscrowCreate is the sponsor’s pledge, not a release', () => {
  const create = explainTx({
    Account: donor,
    Memos: [memo('match', { campaign: 'b1', slot: 'A'.repeat(16), unit: '1000000' })],
    TransactionType: 'EscrowCreate',
  });

  expect(create.what).toContain('sponsor locked');
  expect(create.kind).toBe('match');
});

test('explain: an IOU Payment in RLUSD is an RLUSD gift, and the amount is what arrived, not Amount', () => {
  const iou = {
    Account: donor,
    Amount: { currency: RLUSD_CURRENCY, issuer: rlusdIssuer('xrpl:testnet')!, value: '100' },
    Destination: box,
    DestinationTag: GIFT_PURPOSE.shienkin,
    Memos: [memo('gift', { box: 'b1' })],
    TransactionType: 'Payment',
  };

  const explained = explainTx(iou, undefined, 5_000_000n);

  expect(explained).toMatchObject({ amount: '5 RLUSD', currency: 'RLUSD', kind: 'gift' });

  // No trust-line change read: the named Amount is not reported as if it had arrived.
  expect(explainTx(iou).amount).toBeNull();
});

test('explain: an XRP Payment stays XRP, and the ledger-delivered amount wins over Amount', () => {
  const payment = {
    Account: donor,
    Amount: '9000000',
    Destination: box,
    TransactionType: 'Payment',
  };

  expect(explainTx(payment, '4000000')).toMatchObject({ amount: '4 XRP', currency: 'XRP' });
});

test('explain: a token that is neither XRP nor RLUSD is not called XRP', () => {
  const token = explainTx({
    Account: donor,
    Amount: { currency: 'USD', issuer: box, value: '10' },
    Destination: box,
    TransactionType: 'Payment',
  });

  expect(token.currency).toBeNull();
});

test('explain: an EscrowFinish and an EscrowCancel name the RLUSD moved and who received it', () => {
  const finish = explainTx(
    escrowFinish,
    undefined,
    undefined,
    escrowMove(escrowFinish.TransactionType, escrowFinish.meta),
  );
  const cancel = explainTx(
    escrowCancel,
    undefined,
    undefined,
    escrowMove(escrowCancel.TransactionType, escrowCancel.meta),
  );

  expect(finish).toMatchObject({
    amount: '0.36 RLUSD',
    currency: 'RLUSD',
    owner: 'rGHebFDqAvXx869LjeJuzAdjkyt2MDn6C',
    to: 'rBaVenUCJRT4TDY3usxirgWWyrJsDd3ebF',
  });
  expect(cancel).toMatchObject({
    amount: '0.36 RLUSD',
    currency: 'RLUSD',
    owner: 'rwAnxStXFfGkbKGXvC1nRwVcEbi2bPcFEA',
    to: 'rwAnxStXFfGkbKGXvC1nRwVcEbi2bPcFEA',
  });
});
