import { expect, test } from 'vite-plus/test';
import { decodeAccountId } from 'xrp-dev/address';
import { verifyMessage } from 'xrp-dev/auth';
import {
  decode,
  encode,
  hashTransaction,
  signerMatchesAccount,
  type TxJson,
  verifyTransaction,
} from 'xrp-dev/codec';
import { concatBytes, ed25519 } from 'xrp-dev/crypto';
import { Wallet } from 'xrp-dev/wallet';
import { buildBatch } from '../batch.ts';
import { fromHex, utf8 } from '../hex.ts';
import {
  destroyKeypair,
  type KeyAlgorithm,
  keypairFromEntropy,
  signBatchSigner,
  signBytes,
  signTransaction,
  u32,
} from '../keys.ts';

const algorithms: Array<KeyAlgorithm> = ['secp256k1', 'ed25519'];

const entropies = [new Uint8Array(16), Uint8Array.from({ length: 16 }, (_, i) => i * 17)];

test.each(algorithms)('derives the same keys as xrp-dev Wallet (%s)', (algorithm) => {
  for (const entropy of entropies) {
    const wallet = Wallet.fromEntropy(entropy, { algorithm });
    const keypair = keypairFromEntropy(entropy, algorithm);
    expect(keypair.address).toBe(wallet.address);
    expect(keypair.publicKey).toBe(wallet.publicKey.toUpperCase());
  }
});

test.each(algorithms)('signs a transaction the ledger accepts (%s)', (algorithm) => {
  const keypair = keypairFromEntropy(new Uint8Array(16).fill(7), algorithm);

  const { hash, tx_blob } = signTransaction(keypair, {
    Account: keypair.address,
    Amount: '1000000',
    Destination: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
    Fee: '12',
    Sequence: 1,
    TransactionType: 'Payment',
  });

  expect(verifyTransaction(tx_blob)).toBe(true);
  expect(signerMatchesAccount(tx_blob)).toBe(true);
  expect(hash).toMatch(/^[0-9A-F]{64}$/);
});

const me = keypairFromEntropy(new Uint8Array(16).fill(7), 'ed25519');
const other = keypairFromEntropy(new Uint8Array(16).fill(8), 'ed25519');
const base = { Fee: '12', Sequence: 1 };

const pay = (extra: TxJson = {}): TxJson => ({
  Amount: '1000',
  Destination: other.address,
  TransactionType: 'Payment',
  ...extra,
});

const batch = (inner: Array<TxJson>) =>
  buildBatch({
    account: me.address,
    baseFee: 10n,
    inner,
    lastLedgerSequence: 100,
    mode: 'ALL_OR_NOTHING',
    sequence: 5,
  }).tx;

const withRaw = (edit: (raw: TxJson) => void) => {
  const tx = batch([pay(), pay()]);

  edit(tx.RawTransactions[1]!.RawTransaction);

  return tx;
};

const delegateSet = (authorize: string, permissions: Array<string>): TxJson => ({
  Account: me.address,
  Authorize: authorize,
  Fee: '12',
  Permissions: permissions.map((PermissionValue) => ({ Permission: { PermissionValue } })),
  Sequence: 1,
  TransactionType: 'DelegateSet',
});

test('signs a single-account Batch of plain inners', () => {
  const { tx_blob } = signTransaction(me, batch([pay(), pay()]));

  expect(verifyTransaction(tx_blob)).toBe(true);
  expect(signerMatchesAccount(tx_blob)).toBe(true);
});

const NOT_MINE = "Transaction Account is not this key's address.";
const BAD_INNER = 'Batch inner transaction this key will not sign.';
const NOT_SINGLE = 'Sign a Batch with inners and before its BatchSigners are added.';

test('signs the outer of a Batch with another account’s plain inner, which that account signs as a BatchSigner', () => {
  const tx = withRaw((raw) => (raw.Account = other.address));
  const { tx_blob } = signTransaction(me, tx);

  expect(verifyTransaction(tx_blob)).toBe(true);

  const { BatchSigner } = signBatchSigner(other, decode(tx_blob));
  // rippled 3.4.1+ checkBatchSingleSign: "BCH\0", outer Account and Sequence, Flags, inner count, inner IDs, signer.
  const signed = concatBytes(
    u32(0x42_43_48_00),
    decodeAccountId(me.address),
    u32(tx.Sequence),
    u32(tx.Flags),
    u32(2),
    ...tx.RawTransactions.map(({ RawTransaction }: { RawTransaction: TxJson }) =>
      fromHex(hashTransaction(encode(RawTransaction))),
    ),
    decodeAccountId(other.address),
  );

  expect(BatchSigner).toMatchObject({ Account: other.address, SigningPubKey: other.publicKey });
  expect(
    ed25519.verify(fromHex(BatchSigner.TxnSignature), signed, fromHex(other.publicKey).slice(1)),
  ).toBe(true);
});

const otherSecond = (tx: ReturnType<typeof batch>) => {
  tx.RawTransactions[1]!.RawTransaction.Account = other.address;

  return tx;
};

test.each<[string, TxJson]>([
  ['a Batch with no inner of its own', batch([pay(), pay()])],
  [
    'its inner SetRegularKey',
    otherSecond(batch([pay(), { RegularKey: me.address, TransactionType: 'SetRegularKey' }])),
  ],
  ['a transaction that is not a Batch', { ...base, ...pay({ Account: other.address }) }],
])('refuses to sign as a BatchSigner %s', (_case, tx) => {
  expect(() => signBatchSigner(other, tx)).toThrow();
});

test('the outer account does not sign its own Batch as a BatchSigner', () => {
  expect(() => signBatchSigner(me, otherSecond(batch([pay(), pay()])))).toThrow();
});

test.each<[string, TxJson, string | RegExp]>([
  ['another account', { ...base, Account: other.address, TransactionType: 'AccountSet' }, NOT_MINE],
  [
    'SetRegularKey',
    { ...base, Account: me.address, RegularKey: other.address, TransactionType: 'SetRegularKey' },
    /SetRegularKey/,
  ],
  ['an inner without the inner-batch flag', withRaw((raw) => (raw.Flags = 0)), BAD_INNER],
  ['an inner with a fee', withRaw((raw) => (raw.Fee = '10')), BAD_INNER],
  ['an inner with a key', withRaw((raw) => (raw.SigningPubKey = me.publicKey)), BAD_INNER],
  ['an inner with a Delegate', withRaw((raw) => (raw.Delegate = other.address)), BAD_INNER],
  ['a Batch with BatchSigners', { ...batch([pay(), pay()]), BatchSigners: [] }, NOT_SINGLE],
  ['an empty Batch', { ...batch([pay(), pay()]), RawTransactions: [] }, NOT_SINGLE],
  ['a signed inner', batch([pay(), { ...pay(), TxnSignature: 'AA' }]), BAD_INNER],
  [
    'an inner SignerListSet',
    batch([pay(), { SignerQuorum: 1, TransactionType: 'SignerListSet' }]),
    BAD_INNER,
  ],
  ['a nested Batch', batch([pay(), batch([pay(), pay()])]), BAD_INNER],
  ['an inner DelegateSet', batch([pay(), delegateSet(other.address, ['Payment'])]), BAD_INNER],
  [
    'an inner SetRegularKey',
    batch([pay(), { RegularKey: other.address, TransactionType: 'SetRegularKey' }]),
    BAD_INNER,
  ],
  ['an inner AccountSet', batch([pay(), { TransactionType: 'AccountSet' }]), BAD_INNER],
  [
    'a DelegateSet to itself',
    delegateSet(me.address, ['Payment']),
    'DelegateSet may only grant Payment to another account.',
  ],
  [
    'a delegated AccountSet',
    { ...base, Account: other.address, Delegate: me.address, TransactionType: 'AccountSet' },
    NOT_MINE,
  ],
  ['a Payment from another account', { ...base, ...pay({ Account: other.address }) }, NOT_MINE],
])('refuses to sign %s', (_case, tx, message) => {
  expect(() => signTransaction(me, tx)).toThrow(message);
});

test.each(algorithms)('signs messages verifyMessage accepts (%s)', (algorithm) => {
  const keypair = keypairFromEntropy(new Uint8Array(16).fill(3), algorithm);
  const message = 'xrp.eco 安否 無事です';
  const signature = signBytes(keypair, utf8(message));
  expect(verifyMessage({ message, publicKey: keypair.publicKey, signature })).toBe(keypair.address);
  expect(
    verifyMessage({ message: `${message}!`, publicKey: keypair.publicKey, signature }),
  ).toBeUndefined();
});

test('refuses to sign bytes that look like transaction signing data', () => {
  expect(() => signBytes(me, Uint8Array.of(0x53, 0x54, 0x58, 0, 1, 2))).toThrow(/hash prefix/);
});

test('destroyKeypair zeroes the private key', () => {
  const keypair = keypairFromEntropy(new Uint8Array(16).fill(3), 'ed25519');
  destroyKeypair(keypair);
  expect(keypair.privateKey.every((byte) => byte === 0)).toBe(true);
});
