import { generateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { fbs } from 'fbtee';
import * as v from 'valibot';
import type { TxJson } from 'xrp-dev/codec';
import { focused, registerPasskey } from 'xrp-dev/passkey';
import { entropyFromPrf } from 'xrp-dev/wallet';
import { notifyStored, requestPersistentStorage } from '../lib/storage.ts';
import { exportBackup, parseBackup, type BackupFormat } from './backup.ts';
import { fromBase64Url, toBase64Url } from './hex.ts';
import {
  type BatchSignerEntry,
  destroyKeypair,
  keypairFromEntropy,
  type Keypair,
  signBatchSigner,
  signBytes,
  signTransaction,
} from './keys.ts';
import { forgetTickets } from './offline.ts';
import { openSecret, type SealedSecret, sealSecret } from './secretSeal.ts';
import { algorithm, readWallet, STORAGE_KEY, type StoredWallet } from './walletStore.ts';

// xrp-dev's default PRF input, salt and info. Wallets created before sealing derive their key from it.
const PRF_INPUT = new TextEncoder().encode('xrp-dev/prf/v1');

const secretPayload = v.variant('kind', [
  v.object({ algorithm, entropy: v.string(), kind: v.literal('entropy') }),
  v.object({ kind: v.literal('mnemonic'), passphrase: v.string(), words: v.string() }),
]);

type SecretPayload = v.InferOutput<typeof secretPayload>;

/** No wallet on this device (never made, or forgotten in another tab). */
export const noWalletText = () =>
  fbs(
    'There is no wallet on this device. Create one or restore it from its backup on the Wallet page, then try again.',
    'Wallet: an action needs a wallet but none is saved in this browser',
  );

// Safari may erase a site's storage after 7 days without a visit, and this record is the sealed key's only copy, so
// creation asks the browser to keep it. A refusal changes nothing; the backup still restores the wallet.
const save = (wallet: StoredWallet) => {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(wallet));
  notifyStored(STORAGE_KEY);
  void requestPersistentStorage();
};

// Only this device's record: the passkey stays in the OS and the account stays on the ledger. Without the backup the
// funds are out of reach, so the page asks for proof the backup was saved first.
export const forgetWallet = () => {
  localStorage.removeItem(STORAGE_KEY);
  forgetTickets();
  notifyStored(STORAGE_KEY);
};

const asBytes = (buffer: ArrayBuffer | ArrayBufferView) =>
  ArrayBuffer.isView(buffer)
    ? new Uint8Array(new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength))
    : new Uint8Array(buffer);

// One user-verified ceremony. Needs no network when the passkey is on this device; a phone reached by QR needs
// internet on both sides.
const passkeyPrf = async (credentialId: string) => {
  const credential = await navigator.credentials.get({
    publicKey: {
      allowCredentials: [{ id: fromBase64Url(credentialId), type: 'public-key' }],
      challenge: crypto.getRandomValues(new Uint8Array(32)),
      extensions: { prf: { eval: { first: PRF_INPUT } } },
      userVerification: 'required',
    },
  });

  // SAFETY: a `publicKey` request resolves to a PublicKeyCredential or null (WebAuthn §5.1.4).
  const first = (credential as PublicKeyCredential | null)?.getClientExtensionResults().prf?.results
    ?.first;

  if (!first) {
    throw new Error('This passkey does not support PRF.');
  }

  return asBytes(first);
};

const newPasskey = () =>
  registerPasskey({
    rp: { name: 'xrpeco' },
    user: {
      displayName: 'xrpeco wallet',
      id: crypto.getRandomValues(new Uint8Array(16)),
      name: 'xrpeco wallet',
    },
  });

const keypairOf = (secret: SecretPayload): Keypair => {
  if (secret.kind === 'entropy') {
    return keypairFromEntropy(fromBase64Url(secret.entropy), secret.algorithm);
  }

  const parsed = parseBackup(secret.words, { mnemonicPassphrase: secret.passphrase });

  if (!parsed.ok) {
    throw new Error('The sealed recovery phrase no longer parses.');
  }

  return parsed.keypair;
};

const openSecretPayload = async (stored: StoredWallet, prf: Uint8Array<ArrayBuffer>) => {
  if (stored.kind === 'passkey') {
    const entropy = await entropyFromPrf(prf, { info: PRF_INPUT, salt: PRF_INPUT });

    try {
      return {
        algorithm: 'secp256k1',
        entropy: toBase64Url(entropy),
        kind: 'entropy',
      } satisfies SecretPayload;
    } finally {
      entropy.fill(0);
    }
  }

  const bytes = await openSecret(prf, stored.sealed);

  try {
    return v.parse(secretPayload, JSON.parse(new TextDecoder().decode(bytes)));
  } finally {
    bytes.fill(0);
  }
};

// WebAuthn reports a closed prompt, a timeout and a passkey that is gone with the same NotAllowedError, on purpose.
// xrp-dev wraps it in a PasskeyError whose `cause` is that error.
const promptRefused = (error: unknown): boolean =>
  error instanceof Error && (error.name === 'NotAllowedError' || promptRefused(error.cause));

const openWallet = async (stored: StoredWallet): Promise<SecretPayload> => {
  const prf = await passkeyPrf(stored.credentialId).catch((error: unknown) => {
    throw promptRefused(error)
      ? new Error(
          fbs(
            'The confirmation screen was closed or timed out. Press the button again and choose the passkey named “xrpeco wallet”. Only if you can never choose it (the passkey was deleted): first make sure you have the backup at hand, then forget the wallet on the Wallet page and restore it from the backup.',
            'Wallet: the passkey prompt was closed or timed out; forgetting and restoring is only for a deleted passkey, with the backup at hand',
          ),
        )
      : error;
  });

  try {
    return await openSecretPayload(stored, prf);
  } finally {
    prf.fill(0);
  }
};

type Signer = {
  address: string;
  publicKey: string;
  sign: (tx: TxJson) => { hash: string; tx_blob: string };
  /** This wallet's consent to its own inners in another account's Batch (XLS-56 BatchSigners). */
  signBatch: (tx: TxJson) => BatchSignerEntry;
  signMessage: (bytes: Uint8Array) => string;
};

// Each call is its own passkey ceremony and the key lives only for `sign`, so no script on the page can sign silently.
export const withWallet = async <T>(sign: (signer: Signer) => T | Promise<T>): Promise<T> => {
  const stored = readWallet();

  if (!stored) {
    throw new Error(noWalletText());
  }

  const keypair = keypairOf(await openWallet(stored));

  try {
    if (keypair.address !== stored.address) {
      throw new Error(
        fbs(
          'This passkey opened a different wallet, so nothing was signed. Choose this wallet’s own passkey and try again.',
          'Wallet: the passkey used derives another address than the saved wallet',
        ),
      );
    }

    return await sign({
      address: keypair.address,
      publicKey: keypair.publicKey,
      sign: (tx) => signTransaction(keypair, tx),
      signBatch: (tx) => signBatchSigner(keypair, tx),
      signMessage: (bytes) => signBytes(keypair, bytes),
    });
  } finally {
    destroyKeypair(keypair);
  }
};

export type WalletChoice =
  | { kind: 'passkey' }
  | { kind: 'new-words'; strength: 12 | 24 }
  | { kind: 'import'; passphrase: string; text: string };

type CreatedWallet = { backup: string; format: BackupFormat; wallet: StoredWallet };

const sealInto = async (
  keypair: Keypair,
  secret: SecretPayload,
  format: BackupFormat,
  backup: string,
): Promise<CreatedWallet> => {
  // A cancelled passkey prompt rejects here, so the key and the PRF output are wiped on every path.
  try {
    const { credentialId } = await newPasskey();
    const id = toBase64Url(credentialId);
    // A passkey that never sealed anything would sit in the OS list forever, and each retry would add one more.
    // `focused` only here, for the prompt right after creation: Firefox refuses it while the macOS passkey sheet still
    // holds focus. Every other signature runs at once; waiting on focus there delayed each one by up to 10 s.
    const prf = await focused(() => passkeyPrf(id)).catch(async (error: unknown) => {
      await PublicKeyCredential.signalUnknownCredential?.({
        credentialId: id,
        rpId: location.hostname,
      }).catch(() => {});
      throw error;
    });

    let sealed: SealedSecret;

    try {
      sealed = await sealSecret(prf, new TextEncoder().encode(JSON.stringify(secret)));
    } finally {
      prf.fill(0);
    }

    const wallet: StoredWallet = {
      address: keypair.address,
      algorithm: keypair.algorithm,
      credentialId: id,
      format,
      kind: 'sealed',
      publicKey: keypair.publicKey,
      sealed,
    };

    save(wallet);

    return { backup, format, wallet };
  } finally {
    destroyKeypair(keypair);
  }
};

const makeWallet = async (choice: WalletChoice): Promise<CreatedWallet> => {
  if (choice.kind === 'passkey') {
    const { account, credentialId } = await newPasskey();
    const parsed = parseBackup(account.secretNumbers.join(' '));

    if (!parsed.ok || parsed.keypair.address !== account.address) {
      throw new Error('The backup numbers do not match the new wallet.');
    }

    const wallet: StoredWallet = {
      address: account.address,
      credentialId: toBase64Url(credentialId),
      kind: 'passkey',
      publicKey: parsed.keypair.publicKey,
    };

    destroyKeypair(parsed.keypair);
    save(wallet);

    return { backup: account.secretNumbers.join(' '), format: 'secret-numbers', wallet };
  }

  const text =
    choice.kind === 'new-words'
      ? generateMnemonic(wordlist, choice.strength === 24 ? 256 : 128)
      : choice.text;

  const passphrase = choice.kind === 'import' ? choice.passphrase : '';
  const parsed = parseBackup(text, { mnemonicPassphrase: passphrase });

  if (!parsed.ok) {
    throw new BackupError(parsed.reason);
  }

  const secret: SecretPayload =
    parsed.format === 'mnemonic'
      ? { kind: 'mnemonic', passphrase, words: text.normalize('NFKC').trim().toLowerCase() }
      : {
          algorithm: parsed.keypair.algorithm,
          entropy: toBase64Url(parsed.entropy ?? new Uint8Array()),
          kind: 'entropy',
        };

  return sealInto(parsed.keypair, secret, parsed.format, choice.kind === 'new-words' ? text : '');
};

export const createWallet = (choice: WalletChoice): Promise<CreatedWallet> =>
  makeWallet(choice).catch((error: unknown) => {
    throw promptRefused(error)
      ? new Error(
          fbs(
            'No wallet was made because the passkey prompt was closed or timed out. Press the button again and allow it.',
            'Wallet: the passkey prompt was closed or timed out while making a wallet',
          ),
        )
      : error;
  });

export class BackupError extends Error {
  constructor(readonly reason: 'unknown_format' | 'bad_checksum' | 'bad_words') {
    super(reason);
  }
}

/** Formats this wallet can be written down in. Secret Numbers cannot carry an Ed25519 algorithm tag. */
export const backupFormats = (wallet: StoredWallet): Array<BackupFormat> => {
  if (wallet.kind === 'sealed' && wallet.format === 'mnemonic') {
    return ['mnemonic'];
  }

  if (wallet.kind === 'sealed' && wallet.algorithm === 'ed25519') {
    return ['family-seed'];
  }

  return ['secret-numbers', 'family-seed'];
};

export const revealBackup = async (format: BackupFormat): Promise<string> => {
  const stored = readWallet();

  if (!stored) {
    throw new Error(noWalletText());
  }

  const secret = await openWallet(stored);

  if (secret.kind === 'mnemonic') {
    return secret.words;
  }

  const entropy = fromBase64Url(secret.entropy);

  try {
    if (format === 'mnemonic') {
      throw new Error('This wallet has no recovery phrase.');
    }

    return exportBackup(entropy, secret.algorithm, format);
  } finally {
    entropy.fill(0);
  }
};
