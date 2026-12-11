import { decodeAccountId, publicKeyToAddress } from 'xrp-dev/address';
import {
  decode,
  encode,
  encodeForMultisigning,
  encodeForSigning,
  hashTransaction,
  type TxJson,
} from 'xrp-dev/codec';
import {
  bytesToHex,
  concatBytes,
  ed25519,
  hexToBytes,
  secp256k1,
  sha512Half,
} from 'xrp-dev/crypto';
import { signingRefusal } from 'xrp-dev/wallet';
import { INNER_BATCH_TXN } from './batch.ts';

export type KeyAlgorithm = 'secp256k1' | 'ed25519';

export type Keypair = {
  address: string;
  algorithm: KeyAlgorithm;
  privateKey: Uint8Array;
  /** Hex, upper case, 33 bytes (ed25519 keys carry the `ED` prefix). */
  publicKey: string;
};

export const ED_PREFIX = 0xed;

export const u32 = (n: number) => {
  const bytes = new Uint8Array(4);
  new DataView(bytes.buffer).setUint32(0, n);

  return bytes;
};

// ripple-keypairs' scalar search, as xrp-dev does it: sha512Half(bytes ‖ [discrim] ‖ i) until 0 < k < n.
const deriveScalar = (bytes: Uint8Array, discrim?: number) => {
  for (let i = 0; i <= 0xff_ff_ff_ff; i++) {
    const input = concatBytes(bytes, ...(discrim === undefined ? [] : [u32(discrim)]), u32(i));
    const k = sha512Half(input);
    input.fill(0);

    if (secp256k1.isValidPrivateKey(k)) {
      return k;
    }

    k.fill(0);
  }

  throw new Error('No valid secp256k1 scalar.');
};

export const keypairFromPrivateKey = (privateKey: Uint8Array, algorithm: KeyAlgorithm): Keypair => {
  const publicKey =
    algorithm === 'ed25519'
      ? concatBytes(Uint8Array.of(ED_PREFIX), ed25519.getPublicKey(privateKey))
      : secp256k1.getPublicKey(privateKey);

  return {
    address: publicKeyToAddress(publicKey),
    algorithm,
    privateKey,
    publicKey: bytesToHex(publicKey),
  };
};

export const keypairFromEntropy = (entropy: Uint8Array, algorithm: KeyAlgorithm): Keypair => {
  if (algorithm === 'ed25519') {
    return keypairFromPrivateKey(sha512Half(entropy), algorithm);
  }

  const root = deriveScalar(entropy);
  const tweak = deriveScalar(secp256k1.getPublicKey(root), 0);

  try {
    return keypairFromPrivateKey(secp256k1.addScalars(root, tweak), algorithm);
  } finally {
    root.fill(0);
    tweak.fill(0);
  }
};

export const destroyKeypair = (keypair: Keypair) => keypair.privateKey.fill(0);

const signRaw = ({ algorithm, privateKey }: Keypair, data: Uint8Array) =>
  algorithm === 'ed25519'
    ? ed25519.sign(data, privateKey)
    : secp256k1.sign(sha512Half(data), privateKey);

// Never as a Batch inner: they change who controls the account, which the batch prompt does not show.
const INNER_REFUSED = new Set([
  'AccountSet',
  'Batch',
  'DelegateSet',
  'SetRegularKey',
  'SignerListSet',
]);

// Each inner is authorized by its own account: by the outer signature for the outer account's, by a BatchSigner for
// another account's. Either way an inner must be plain, so no key ever signs an authority change through a Batch.
const innerRefusal = (inner: TxJson | undefined): string | undefined =>
  !inner ||
  (Number(inner.Flags ?? 0) & INNER_BATCH_TXN) === 0 ||
  inner.Fee !== '0' ||
  inner.SigningPubKey !== '' ||
  inner.TxnSignature !== undefined ||
  inner.Delegate !== undefined ||
  INNER_REFUSED.has(String(inner.TransactionType))
    ? 'Batch inner transaction this key will not sign.'
    : signingRefusal(inner);

const batchInners = (tx: TxJson): Array<TxJson | undefined> =>
  Array.isArray(tx.RawTransactions)
    ? tx.RawTransactions.map((entry: { RawTransaction?: TxJson }) => entry.RawTransaction)
    : [];

// xrp-dev refuses every Batch (inners unseen) and DelegateSet (hands over authority). xrpeco signs Batches of plain
// inners, and DelegateSet that only lets another account send payments (an empty list revokes).
const refusalOf = (tx: TxJson, signer: string): string | undefined => {
  if (tx.TransactionType === 'Batch') {
    const inners = batchInners(tx);

    if (inners.length === 0 || tx.BatchSigners !== undefined) {
      return 'Sign a Batch with inners and before its BatchSigners are added.';
    }

    return inners.map(innerRefusal).find(Boolean);
  }

  if (tx.TransactionType === 'DelegateSet') {
    const permissions = tx.Permissions;

    return tx.Authorize !== signer &&
      Array.isArray(permissions) &&
      permissions.every(
        (entry: { Permission?: { PermissionValue?: unknown } }) =>
          entry.Permission?.PermissionValue === 'Payment',
      )
      ? undefined
      : 'DelegateSet may only grant Payment to another account.';
  }

  return signingRefusal(tx);
};

// Same refusals as xrp-dev's Wallet (except the Batch / DelegateSet above): no transfers of account authority, and
// no transaction signing data passed off as a message. A delegate signs a Payment for another Account via `Delegate`.
export const signTransaction = (keypair: Keypair, tx: TxJson) => {
  const unsigned = { ...tx, SigningPubKey: keypair.publicKey };
  const canonical = decode(encode(unsigned));
  const refusal = refusalOf(canonical, keypair.address);

  if (refusal) {
    throw new Error(refusal);
  }

  const delegated =
    canonical.TransactionType === 'Payment' && canonical.Delegate === keypair.address;

  if (canonical.Account !== keypair.address && !delegated) {
    throw new Error("Transaction Account is not this key's address.");
  }

  const tx_blob = encode({
    ...unsigned,
    TxnSignature: bytesToHex(signRaw(keypair, encodeForSigning(unsigned))),
  });

  return { hash: hashTransaction(tx_blob), tx_blob };
};

/** One entry of a multisigned transaction's `Signers`. */
export type SignerEntry = { Account: string; SigningPubKey: string; TxnSignature: string };

// A co-signer signs the exact transaction every other signer sees: SigningPubKey empty, no signatures yet. The same
// refusals as a single signature apply, so co-signing can never hand the account to another key either.
export const signForMultisig = (keypair: Keypair, tx: TxJson): SignerEntry => {
  if (tx.SigningPubKey !== '' || tx.TxnSignature !== undefined || tx.Signers !== undefined) {
    throw new Error('Co-sign only the unsigned transaction: empty SigningPubKey, no signatures.');
  }

  const canonical = decode(encode(tx));
  const refusal = signingRefusal(canonical);

  if (refusal) {
    throw new Error(refusal);
  }

  if (canonical.Account === keypair.address) {
    throw new Error('An account cannot co-sign its own transaction.');
  }

  return {
    Account: keypair.address,
    SigningPubKey: keypair.publicKey,
    TxnSignature: bytesToHex(signRaw(keypair, encodeForMultisigning(canonical, keypair.address))),
  };
};

// rippled's HashPrefix::Batch, "BCH\0".
const BATCH_PREFIX = 0x42_43_48_00;

/** One entry of a Batch's `BatchSigners` (XLS-56): another account's consent to its own inners. */
export type BatchSignerEntry = { BatchSigner: SignerEntry };

// rippled 3.4.1+ (STTx::checkBatchSingleSign, include/xrpl/protocol/Batch.h): the prefix, the outer Account and its
// Sequence (or TicketSequence), the Flags, the inner count and every inner's ID, then the signer's own account ID.
// XLS-56's text omits the outer account, sequence and signer, which bind the consent to this one Batch. It covers
// the whole batch, not just the signer's inners; the outer signature does not cover BatchSigners, so either signs first.
export const signBatchSigner = (keypair: Keypair, tx: TxJson): BatchSignerEntry => {
  const canonical = decode(encode(tx));
  const inners = batchInners(canonical);

  if (
    canonical.TransactionType !== 'Batch' ||
    canonical.Account === keypair.address ||
    !inners.some((inner) => inner?.Account === keypair.address)
  ) {
    throw new Error('Only a Batch of another account that holds this key’s inner is co-signed.');
  }

  const refusal = inners.map(innerRefusal).find(Boolean);

  if (refusal) {
    throw new Error(refusal);
  }

  const signed = concatBytes(
    u32(BATCH_PREFIX),
    decodeAccountId(String(canonical.Account)),
    u32(Number(canonical.Sequence || canonical.TicketSequence)),
    u32(Number(canonical.Flags ?? 0) >>> 0),
    u32(inners.length),
    ...inners.map((inner) => hexToBytes(hashTransaction(encode(inner as TxJson)))),
    decodeAccountId(keypair.address),
  );

  return {
    BatchSigner: {
      Account: keypair.address,
      SigningPubKey: keypair.publicKey,
      TxnSignature: bytesToHex(signRaw(keypair, signed)),
    },
  };
};

const ASF_DISABLE_MASTER = 4;

// The one place an account's own key hands its authority over: tools/demo/relief-accounts.ts --multisig sets the relief
// issuer's SignerList and then switches its master key off (or, rolling back, empties the list). Nothing the app sends
// at run time reaches this; every other transaction goes through `signTransaction` and its refusals.
export const signAuthorityChange = (keypair: Keypair, tx: TxJson) => {
  const unsigned = { ...tx, SigningPubKey: keypair.publicKey };
  const canonical = decode(encode(unsigned));

  const allowed =
    canonical.TransactionType === 'SignerListSet' ||
    (canonical.TransactionType === 'AccountSet' &&
      canonical.SetFlag === ASF_DISABLE_MASTER &&
      canonical.ClearFlag === undefined);

  if (!allowed || canonical.Account !== keypair.address) {
    throw new Error('Only SignerListSet or AccountSet asfDisableMaster on this key’s own account.');
  }

  const tx_blob = encode({
    ...unsigned,
    TxnSignature: bytesToHex(signRaw(keypair, encodeForSigning(unsigned))),
  });

  return { hash: hashTransaction(tx_blob), tx_blob };
};

const hasHashPrefix = (bytes: Uint8Array) =>
  bytes.length >= 4 &&
  bytes[3] === 0 &&
  [0, 1, 2].every((i) => bytes[i] >= 0x41 && bytes[i] <= 0x5a);

export const signBytes = (keypair: Keypair, bytes: Uint8Array): string => {
  if (hasHashPrefix(bytes)) {
    throw new Error('Message starts with an XRPL hash prefix; sign transactions instead.');
  }

  return bytesToHex(signRaw(keypair, bytes));
};
