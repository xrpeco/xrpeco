import { expect, test } from 'vite-plus/test';
import { decode, encode, type TxJson } from 'xrp-dev/codec';
import { testWallet } from '../../test/fakes.ts';
import { RLUSD_TESTNET_ISSUER } from '../escrow.ts';
import { XRPECO_SOURCE_TAG } from '../meaning.ts';
import {
  buildOfflineChannelClaim,
  buildOfflineMptPayment,
  buildOfflinePayment,
  buildOfflineRlusdPayment,
  checkOfflinePayment,
  OFFLINE_FEE_CONGESTED,
  OFFLINE_FEE_MAX_DROPS,
  paymentRequestUri,
} from '../offline.ts';
import { channelId, deriveChannelKey, signChannelClaim } from '../paychan.ts';
import { parseXrplAddress } from '../schemas.ts';
import { issuanceId } from '../voucher.ts';

const payer = testWallet(1);
const payee = testWallet(2);
const me = payee.address;

const pay = (drops: bigint) =>
  payer.sign(buildOfflinePayment({ account: payer.address, destination: me, drops, ticket: 7 }))
    .tx_blob;

test('accepts a signed ticket payment', () => {
  const blob = pay(1_000_000n);
  const result = checkOfflinePayment(blob, { known: [], me });
  expect(result).toMatchObject({ drops: 1_000_000n, from: payer.address, ok: true });
});

test('rejects a tampered signature', () => {
  const blob = pay(1_000_000n);
  const signature = String(decode(blob).TxnSignature);
  const index = blob.indexOf(signature) + 10;
  const flipped = blob.slice(0, index) + (blob[index] === '0' ? '1' : '0') + blob.slice(index + 1);
  expect(checkOfflinePayment(flipped, { known: [], me })).toEqual({
    ok: false,
    reason: 'bad_signature',
  });
});

test('rejects a payment for someone else', () => {
  expect(checkOfflinePayment(pay(1n), { known: [], me: payer.address })).toEqual({
    ok: false,
    reason: 'not_for_me',
  });
});

test('rejects over 20 XRP', () => {
  expect(checkOfflinePayment(pay(20_000_001n), { known: [], me })).toEqual({
    ok: false,
    reason: 'over_limit',
  });
  expect(checkOfflinePayment(pay(20_000_000n), { known: [], me }).ok).toBe(true);
});

type OfflineTx = ReturnType<typeof buildOfflinePayment>;

// Each case is signed on its own: the signature is checked first, so a field edit needs a fresh one.
test.each<[string, (tx: OfflineTx) => TxJson, string]>([
  [
    'a payment without a ticket',
    ({ TicketSequence: _, ...tx }) => ({ ...tx, Sequence: 1 }),
    'no_ticket',
  ],
  ['a ticket payment with a non-zero Sequence', (tx) => ({ ...tx, Sequence: 1 }), 'no_ticket'],
  [
    'a ticket payment with a LastLedgerSequence',
    (tx) => ({ ...tx, LastLedgerSequence: 98_765_432 }),
    'no_ticket',
  ],
  [
    'issued currency',
    (tx) => ({ ...tx, Amount: { currency: 'USD', issuer: payer.address, value: '1' } }),
    'unsupported_asset',
  ],
])('rejects %s', (_name, edit, reason) => {
  const base = buildOfflinePayment({
    account: payer.address,
    destination: me,
    drops: 1n,
    ticket: 7,
  });

  const blob = payer.sign(edit(base)).tx_blob;

  expect(checkOfflinePayment(blob, { known: [], me })).toEqual({ ok: false, reason });
});

test('rejects a blob already received', () => {
  const blob = pay(1n);
  const first = checkOfflinePayment(blob, { known: new Set(), me });

  if (!first.ok) {
    throw new Error(first.reason);
  }

  expect(checkOfflinePayment(blob, { known: new Set([first.hash]), me })).toEqual({
    ok: false,
    reason: 'duplicate',
  });
});

// The ledger would refuse it (temBAD_AMOUNT), so it must not show as a pending receipt.
test('rejects a zero payment', () => {
  expect(checkOfflinePayment(pay(0n), { known: [], me })).toEqual({
    ok: false,
    reason: 'unsupported_asset',
  });
});

test('rejects garbage', () => {
  expect(checkOfflinePayment('ZZ', { known: [], me })).toEqual({ ok: false, reason: 'unreadable' });

  const unsigned = encode(
    buildOfflinePayment({ account: payer.address, destination: me, drops: 1n, ticket: 7 }),
  );

  expect(checkOfflinePayment(unsigned, { known: [], me })).toEqual({
    ok: false,
    reason: 'bad_signature',
  });
});

// One XRP ticket payment to `me` with fields changed after building, as a tampering or careless signer would.
const altered = (fields: Partial<TxJson>) =>
  payer.sign({
    ...buildOfflinePayment({ account: payer.address, destination: me, drops: 1n, ticket: 7 }),
    ...fields,
  }).tx_blob;

test.each([
  ['a partial payment', altered({ Flags: 0x00_02_00_00 }), me, 'unsupported_asset'],
  [
    'a payment to oneself',
    payer.sign(
      buildOfflinePayment({
        account: payer.address,
        destination: payer.address,
        drops: 1n,
        ticket: 7,
      }),
    ).tx_blob,
    payer.address,
    'not_for_me',
  ],
  ['a fee below the offline fee', altered({ Fee: '9' }), me, 'not_payment'],
  ['a NetworkID', altered({ NetworkID: 1234 }), me, 'no_ticket'],
  // A delegate's signature could spend from an account that never handed over its Ticket.
  ['a Delegate', altered({ Delegate: testWallet(3).address }), me, 'no_ticket'],
  // SendMax makes it a cross-currency payment: what arrives is no longer the Amount shown.
  [
    'a SendMax',
    altered({ SendMax: { currency: 'USD', issuer: testWallet(3).address, value: '1' } }),
    me,
    'unsupported_asset',
  ],
])('refuses %s', (_label, blob, receiver, reason) => {
  expect(checkOfflinePayment(blob, { known: [], me: receiver })).toEqual({ ok: false, reason });
});

test('refuses a payment on a ticket this receiver already used', () => {
  expect(
    checkOfflinePayment(pay(1n), { known: [], me, usedTickets: [`${payer.address}:7`] }),
  ).toEqual({ ok: false, reason: 'duplicate' });
});

const mptId = issuanceId(42, testWallet(3).address);

const rlusdTx = (ticket: number, value: string) =>
  payer.sign(
    buildOfflineRlusdPayment({
      account: payer.address,
      destination: me,
      issuer: RLUSD_TESTNET_ISSUER,
      ticket,
      value,
    }),
  );

const mptTx = (ticket: number, value: string) =>
  payer.sign(
    buildOfflineMptPayment({
      account: payer.address,
      destination: me,
      issuanceId: mptId,
      ticket,
      value,
    }),
  );

test('accepts an RLUSD payment within the cap from the issuer the receiver allows', () => {
  const signed = rlusdTx(11, '25.5');

  expect(
    checkOfflinePayment(signed.tx_blob, {
      allowedRlusdIssuer: RLUSD_TESTNET_ISSUER,
      known: [],
      me,
    }),
  ).toEqual({
    asset: { kind: 'rlusd', value: '25.5' },
    drops: 0n,
    from: payer.address,
    hash: signed.hash,
    kind: 'payment',
    ok: true,
    ticket: 11,
  });
});

test('accepts a voucher MPT payment within the cap for an issuance the receiver allows', () => {
  const signed = mptTx(13, '5');

  expect(checkOfflinePayment(signed.tx_blob, { allowedMpts: [mptId], known: [], me })).toEqual({
    asset: { issuanceId: mptId, kind: 'mpt', value: '5' },
    drops: 0n,
    from: payer.address,
    hash: signed.hash,
    kind: 'payment',
    ok: true,
    ticket: 13,
  });
});

test.each([
  ['RLUSD the receiver allows no issuer for', rlusdTx(11, '25.5').tx_blob, {}, 'unsupported_asset'],
  [
    'RLUSD over the cap',
    rlusdTx(12, '100.01').tx_blob,
    { allowedRlusdIssuer: RLUSD_TESTNET_ISSUER },
    'over_limit',
  ],
  ['an MPT the receiver does not allow', mptTx(13, '5').tx_blob, {}, 'unsupported_asset'],
  ['an MPT over the cap', mptTx(14, '100001').tx_blob, { allowedMpts: [mptId] }, 'over_limit'],
])('refuses %s', (_label, blob, allowed, reason) => {
  expect(checkOfflinePayment(blob, { ...allowed, known: [], me })).toEqual({ ok: false, reason });
});

test('a shop QR with an amount reads back as that amount', () => {
  const uri = paymentRequestUri(me, 12_500_000n);
  expect(uri).toBe(`xrpl:${me}?amount=12.5`);
  expect(parseXrplAddress(uri)).toMatchObject({ address: me, amount: '12.5' });
  expect(paymentRequestUri(me, null)).toBe(me);
});

// The shop (channel destination) signs its claim with a Ticket so anyone with signal can carry it to the ledger.
const channelClaim = (signer: typeof payer, extra: Partial<TxJson> = {}) => {
  const key = deriveChannelKey('AB'.repeat(64));
  const id = channelId(payer.address, payee.address, 9);
  const signature = signChannelClaim(key.privateKey, id, 3_000_000n);
  const { publicKey } = key;
  key.destroy();

  return {
    channel: { channelId: id, destination: payee.address },
    signed: signer.sign({
      ...buildOfflineChannelClaim({
        account: signer.address,
        amountDrops: 3_000_000n,
        channelId: id,
        publicKey,
        signature,
        ticket: 21,
      }),
      ...extra,
    }),
  };
};

test('a Ticket-signed channel claim from the shop is accepted for relay', () => {
  const { channel, signed } = channelClaim(payee);
  const relayer = testWallet(3).address;

  expect(checkOfflinePayment(signed.tx_blob, { known: [], me: relayer })).toEqual({
    balanceDrops: 3_000_000n,
    channelId: channel.channelId,
    drops: 0n,
    from: payee.address,
    hash: signed.hash,
    kind: 'channel',
    ok: true,
    ticket: 21,
  });

  expect(
    checkOfflinePayment(signed.tx_blob, { channels: [channel], known: [], me: relayer }).ok,
  ).toBe(true);
});

test('a channel claim with LastLedgerSequence, or signed by someone other than the destination, is refused', () => {
  expect(
    checkOfflinePayment(channelClaim(payee, { LastLedgerSequence: 99 }).signed.tx_blob, {
      known: [],
      me,
    }),
  ).toEqual({ ok: false, reason: 'no_ticket' });

  const { channel, signed } = channelClaim(testWallet(3));

  expect(checkOfflinePayment(signed.tx_blob, { channels: [channel], known: [], me })).toEqual({
    ok: false,
    reason: 'not_destination',
  });
});

// A payer expecting congestion signs a higher Fee; the receiver still caps it, or a carried QR could burn the payer's XRP.
test('the congestion fee preset is signed into the blob and accepted, and a fee above the cap is refused', () => {
  const signed = (fee: string) =>
    payer.sign(
      buildOfflinePayment({ account: payer.address, destination: me, drops: 1n, fee, ticket: 30 }),
    ).tx_blob;

  const congested = signed(OFFLINE_FEE_CONGESTED);
  expect(decode(congested).Fee).toBe('1000');
  expect(checkOfflinePayment(congested, { known: [], me }).ok).toBe(true);

  expect(OFFLINE_FEE_MAX_DROPS).toBe(1000n);
  expect(
    checkOfflinePayment(signed(String(OFFLINE_FEE_MAX_DROPS + 1n)), { known: [], me }),
  ).toEqual({ ok: false, reason: 'fee_too_high' });
});

test('a Ticket-signed channel claim carries the congestion fee too', () => {
  const key = deriveChannelKey('CD'.repeat(64));
  const id = channelId(payer.address, payee.address, 10);

  const tx = buildOfflineChannelClaim({
    account: payee.address,
    amountDrops: 1_000_000n,
    channelId: id,
    fee: OFFLINE_FEE_CONGESTED,
    publicKey: key.publicKey,
    signature: signChannelClaim(key.privateKey, id, 1_000_000n),
    ticket: 31,
  });

  key.destroy();
  expect(tx.Fee).toBe('1000');
  expect(tx.SourceTag).toBe(XRPECO_SOURCE_TAG);
  expect(checkOfflinePayment(payee.sign(tx).tx_blob, { known: [], me: payer.address }).ok).toBe(
    true,
  );
});
