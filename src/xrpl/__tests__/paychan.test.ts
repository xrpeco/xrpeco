import { expect, test } from 'vite-plus/test';
import { Wallet } from 'xrp-dev/wallet';
import { freshStorage } from '../../test/fakes.ts';
import {
  channelId,
  channelKeyChallenge,
  checkChannelClaim,
  deriveChannelKey,
  encodeClaimQr,
  exportChannelBackup,
  LONG_SETTLE_DELAY_SECONDS,
  parseClaimQr,
  paymentChannelCloseTx,
  paymentChannelCreateTx,
  readChannelNonce,
  recordSentClaimDrops,
  restoreChannelBackup,
  saveChannelNonce,
  signChannelClaim,
  TF_PAYCHAN_CLOSE,
  verifyChannelClaim,
  type CachedChannel,
} from '../paychan.ts';
import { RIPPLE_EPOCH } from '../rippleTime.ts';

// Verified on live XRPL testnet (rippled 3.5.0-rc6, ledger seq 83209).
test('channelId matches live rippled PayChannel keylet calculation', () => {
  expect(
    channelId('rHev2AfXbXnjbqajU3eAwCJajLD9JxMco1', 'rE3LNga5LxT5oRsqBMfAHrHn1ba2xYCb3k', 83_209),
  ).toBe('F5450FF3501864F9B470F6418A7075789D43D4AA07CF11957F3AAD3CDE913CA9');
});

test('paymentChannelCloseTx sets tfClose (0x00020000) and uppercases channel ID', () => {
  const tx = paymentChannelCloseTx({
    account: 'rHev2AfXbXnjbqajU3eAwCJajLD9JxMco1',
    channelId: 'f5450ff3501864f9b470f6418a7075789d43d4aa07cf11957f3aad3cde913ca9',
  });

  expect(tx).toEqual({
    Account: 'rHev2AfXbXnjbqajU3eAwCJajLD9JxMco1',
    Channel: 'F5450FF3501864F9B470F6418A7075789D43D4AA07CF11957F3AAD3CDE913CA9',
    Flags: TF_PAYCHAN_CLOSE,
    TransactionType: 'PaymentChannelClaim',
  });
});

test('dedicated channel key derivation is deterministic for both ed25519 and secp256k1 wallets', () => {
  const destination = 'rE3LNga5LxT5oRsqBMfAHrHn1ba2xYCb3k';
  const challenge = channelKeyChallenge(destination, 'nonce-1');

  for (const algorithm of ['ed25519', 'secp256k1'] as const) {
    const wallet = Wallet.fromEntropy(new Uint8Array(16).fill(algorithm === 'ed25519' ? 11 : 12), {
      algorithm,
    });

    const k1 = deriveChannelKey(wallet.signMessage(challenge));
    const k2 = deriveChannelKey(wallet.signMessage(challenge));

    expect(k1.publicKey).toBe(k2.publicKey);
    expect(k1.publicKey).toMatch(/^ED[0-9A-F]{64}$/);
    k1.destroy();
    k2.destroy();
    wallet.destroy();
  }
});

test('signChannelClaim and verifyChannelClaim accept valid claims and reject tampering', () => {
  const wallet = Wallet.fromEntropy(new Uint8Array(16).fill(7), { algorithm: 'ed25519' });
  const destination = 'rE3LNga5LxT5oRsqBMfAHrHn1ba2xYCb3k';
  const key = deriveChannelKey(wallet.signMessage(channelKeyChallenge(destination, 'n1')));
  const id = channelId(wallet.address, destination, 42);
  const sig = signChannelClaim(key.privateKey, id, 25_000_000n);

  expect(
    verifyChannelClaim({
      amountDrops: 25_000_000n,
      channelId: id,
      publicKey: key.publicKey,
      signature: sig,
    }),
  ).toBe(true);

  expect(
    verifyChannelClaim({
      amountDrops: 25_000_001n,
      channelId: id,
      publicKey: key.publicKey,
      signature: sig,
    }),
  ).toBe(false);

  expect(
    verifyChannelClaim({
      amountDrops: 25_000_000n,
      channelId: 'A'.repeat(64),
      publicKey: key.publicKey,
      signature: sig,
    }),
  ).toBe(false);

  // Compact QR round-trip fits well under 250 bytes.
  const qr = encodeClaimQr({ amountDrops: 25_000_000n, channelId: id, signature: sig });

  expect(qr.length).toBeLessThan(250);
  expect(parseClaimQr(qr)).toEqual({
    amountDrops: 25_000_000n,
    channelId: id,
    signature: sig,
  });

  key.destroy();
  wallet.destroy();
});

// One 50 XRP channel with 5 XRP already claimed, read 60 seconds ago, shared by the checkChannelClaim tests.
const claimPayer = Wallet.fromEntropy(new Uint8Array(16).fill(1), { algorithm: 'ed25519' });
const claimReceiver = Wallet.fromEntropy(new Uint8Array(16).fill(2), { algorithm: 'ed25519' });
const claimKey = deriveChannelKey(
  claimPayer.signMessage(channelKeyChallenge(claimReceiver.address, 'c1')),
);
const claimChannelId = channelId(claimPayer.address, claimReceiver.address, 100);
const claimNow = RIPPLE_EPOCH + 10_000;

const claimChannel: CachedChannel = {
  account: claimPayer.address,
  amount: '50000000',
  balance: '5000000',
  cachedAt: claimNow - 60,
  cancelAfter: 200_000,
  channelId: claimChannelId,
  destination: claimReceiver.address,
  publicKey: claimKey.publicKey,
  settleDelay: 3 * 86_400,
};

const claimQr = (drops: bigint, privateKey = claimKey.privateKey) =>
  encodeClaimQr({
    amountDrops: drops,
    channelId: claimChannelId,
    signature: signChannelClaim(privateKey, claimChannelId, drops),
  });

// The receiver already holds a 30 XRP claim on this channel.
const savedClaim = [
  {
    account: claimPayer.address,
    amountDrops: '30000000',
    channelId: claimChannelId,
    deltaDrops: '25000000',
    publicKey: claimKey.publicKey,
    receivedAt: claimNow * 1000,
    signature: signChannelClaim(claimKey.privateKey, claimChannelId, 30_000_000n),
  },
];

const forgedKey = deriveChannelKey(
  claimPayer.signMessage(channelKeyChallenge(claimReceiver.address, 'forged')),
);

// A claim above the ledger balance passes even over the 20 XRP Ticket cap (5 XRP -> 30 XRP, delta 25 XRP).
test('checkChannelClaim accepts a signed claim above what the channel has paid', () => {
  expect(
    checkChannelClaim(claimQr(30_000_000n), {
      channels: [claimChannel],
      me: claimReceiver.address,
      nowUnix: claimNow,
      saved: [],
    }),
  ).toMatchObject({
    account: claimPayer.address,
    amountDrops: 30_000_000n,
    deltaDrops: 25_000_000n,
    ok: true,
  });
});

test.each([
  ['a total no higher than the saved claim', claimQr(30_000_000n), {}, 'not_higher'],
  ['a total above the channel amount', claimQr(50_000_001n), {}, 'over_channel'],
  // An offline receiver could not redeem in time.
  [
    'a claim within a day of CancelAfter',
    claimQr(35_000_000n),
    { nowUnix: RIPPLE_EPOCH + 200_000 - 86_400 },
    'expired',
  ],
  // The payer could close the channel before the receiver is back online.
  [
    'a channel whose SettleDelay is under a day',
    claimQr(35_000_000n),
    { channels: [{ ...claimChannel, settleDelay: 3600 }] },
    'short_settle',
  ],
  // A close requested after the last read expires SettleDelay later, so an older cache cannot promise payment.
  [
    'a cache older than SettleDelay minus the redeem day',
    claimQr(35_000_000n),
    { nowUnix: claimNow - 60 + 2 * 86_400 + 1 },
    'stale_cache',
  ],
  [
    'a channel never read with a time',
    claimQr(35_000_000n),
    { channels: [{ ...claimChannel, cachedAt: undefined }] },
    'stale_cache',
  ],
  [
    'a claim on another account’s channel',
    claimQr(35_000_000n),
    { me: claimPayer.address },
    'not_for_me',
  ],
  [
    'a claim signed by another key',
    claimQr(35_000_000n, forgedKey.privateKey),
    {},
    'bad_signature',
  ],
])('checkChannelClaim refuses %s', (_label, qr, overrides, reason) => {
  expect(
    checkChannelClaim(qr, {
      channels: [claimChannel],
      me: claimReceiver.address,
      nowUnix: claimNow,
      saved: savedClaim,
      ...overrides,
    }),
  ).toEqual({ ok: false, reason });
});

// Where long blackouts are expected a channel gets a 7-day SettleDelay, and the shop's offline window follows it.
test('a 7-day SettleDelay channel keeps accepting claims after a 3-day one has gone stale', () => {
  const payer = Wallet.fromEntropy(new Uint8Array(16).fill(3), { algorithm: 'ed25519' });
  const receiver = Wallet.fromEntropy(new Uint8Array(16).fill(4), { algorithm: 'ed25519' });
  const key = deriveChannelKey(payer.signMessage(channelKeyChallenge(receiver.address, 'long')));
  const id = channelId(payer.address, receiver.address, 7);
  const nowUnix = RIPPLE_EPOCH + 1_000_000;

  expect(
    paymentChannelCreateTx({
      account: payer.address,
      amountDrops: 10_000_000n,
      destination: receiver.address,
      publicKey: key.publicKey,
      settleDelay: LONG_SETTLE_DELAY_SECONDS,
    }).SettleDelay,
  ).toBe(7 * 86_400);

  const channel: CachedChannel = {
    account: payer.address,
    amount: '10000000',
    balance: '0',
    cachedAt: nowUnix - 4 * 86_400,
    channelId: id,
    destination: receiver.address,
    publicKey: key.publicKey,
    settleDelay: LONG_SETTLE_DELAY_SECONDS,
  };

  const qr = encodeClaimQr({
    amountDrops: 1_000_000n,
    channelId: id,
    signature: signChannelClaim(key.privateKey, id, 1_000_000n),
  });

  const check = (settleDelay: number) =>
    checkChannelClaim(qr, {
      channels: [{ ...channel, settleDelay }],
      me: receiver.address,
      nowUnix,
      saved: [],
    });

  expect(check(LONG_SETTLE_DELAY_SECONDS)).toMatchObject({ ok: true });
  expect(check(3 * 86_400)).toEqual({ ok: false, reason: 'stale_cache' });

  key.destroy();
  payer.destroy();
  receiver.destroy();
});

// A new device needs the nonce to re-derive the channel key and the running total to sign above what it already gave.
test('the channel backup restores signing nonces and running totals on a new device', () => {
  freshStorage();
  expect(exportChannelBackup()).toBeNull();

  saveChannelNonce('ed' + 'AB'.repeat(32), 'nonce-1');
  recordSentClaimDrops('cd'.repeat(32), 30_000_000n);
  recordSentClaimDrops('EF'.repeat(32), 5_000_000n);
  const backup = exportChannelBackup();

  freshStorage();
  expect(restoreChannelBackup('not a backup')).toBe(false);
  // The new device has already signed a higher total for this channel: restoring must not lower it.
  recordSentClaimDrops('CD'.repeat(32), 40_000_000n);
  expect(restoreChannelBackup(backup ?? '')).toBe(true);

  expect(readChannelNonce('ED' + 'AB'.repeat(32))).toBe('nonce-1');
  expect(JSON.parse(localStorage.getItem('eco:paychan-sent') ?? '{}')).toEqual({
    ['CD'.repeat(32)]: '40000000',
    ['EF'.repeat(32)]: '5000000',
  });
});
