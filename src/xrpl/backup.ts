import { HDKey } from '@scure/bip32';
import { mnemonicToSeedSync, validateMnemonic } from '@scure/bip39';
import { wordlist } from '@scure/bip39/wordlists/english.js';
import { decodeSeed, encodeSeed } from 'xrp-dev/address';
import { toSecretNumbers } from 'xrp-dev/wallet';
import {
  type KeyAlgorithm,
  type Keypair,
  keypairFromEntropy,
  keypairFromPrivateKey,
} from './keys.ts';

export type BackupFormat = 'secret-numbers' | 'family-seed' | 'mnemonic';

type ParsedBackup =
  | { entropy?: Uint8Array; format: BackupFormat; keypair: Keypair; ok: true }
  | { ok: false; reason: 'unknown_format' | 'bad_checksum' | 'bad_words' };

// xrpl.js `Wallet.fromMnemonic` default, so imported addresses match other XRPL wallets.
const BIP44_XRP = "m/44'/144'/0'/0/0";
const MNEMONIC_LENGTHS = [12, 15, 18, 21, 24];

export const exportBackup = (
  entropy: Uint8Array,
  algorithm: KeyAlgorithm,
  format: 'secret-numbers' | 'family-seed',
) => {
  if (format === 'secret-numbers' && algorithm === 'ed25519') {
    throw new Error('Ed25519 keys cannot be exported as Secret Numbers.');
  }

  return format === 'secret-numbers'
    ? toSecretNumbers(entropy).join(' ')
    : encodeSeed(entropy, algorithm);
};

// NFKC folds full-width digits, letters and the ideographic space typed on Japanese keyboards.
const normalize = (text: string) => text.normalize('NFKC').trim().replaceAll(/\s+/g, ' ');

const secretDigits = (text: string) => text.replaceAll(/[\s-]/g, '');

export const detectBackup = (text: string): BackupFormat | null => {
  const normalized = normalize(text);

  if (/^\d{48}$/.test(secretDigits(normalized))) {
    return 'secret-numbers';
  }

  if (/^s[1-9A-HJ-NP-Za-km-z]{24,30}$/.test(normalized)) {
    return 'family-seed';
  }

  const words = normalized.toLowerCase().split(' ');

  return words.every((word) => /^[a-z]+$/.test(word)) && MNEMONIC_LENGTHS.includes(words.length)
    ? 'mnemonic'
    : null;
};

const checksum = (position: number, value: number) => (value * (position * 2 + 1)) % 9;

const secretNumbersEntropy = (text: string) => {
  const groups = secretDigits(text).match(/\d{6}/g) ?? [];
  const entropy = new Uint8Array(16);

  for (const [i, group] of groups.entries()) {
    const value = Number(group.slice(0, 5));

    if (value > 0xff_ff || checksum(i, value) !== Number(group[5])) {
      entropy.fill(0);

      return null;
    }

    entropy[i * 2] = value >> 8;
    entropy[i * 2 + 1] = value & 0xff;
  }

  return entropy;
};

const decodeFamilySeed = (seed: string) => {
  try {
    return decodeSeed(seed);
  } catch {
    return null;
  }
};

const mnemonicKeypair = (mnemonic: string, passphrase: string) => {
  const seed = mnemonicToSeedSync(mnemonic, passphrase);
  const node = HDKey.fromMasterSeed(seed).derive(BIP44_XRP);
  seed.fill(0);
  const privateKey = node.privateKey?.slice();
  node.wipePrivateData();

  if (!privateKey) {
    throw new Error('BIP32 derivation produced no private key.');
  }

  return keypairFromPrivateKey(privateKey, 'secp256k1');
};

/** `algorithm` applies to Secret Numbers only: a family seed names its own, a mnemonic is secp256k1. */
export const parseBackup = (
  text: string,
  {
    algorithm = 'secp256k1',
    mnemonicPassphrase = '',
  }: {
    algorithm?: KeyAlgorithm;
    mnemonicPassphrase?: string;
  } = {},
): ParsedBackup => {
  const format = detectBackup(text);
  const normalized = normalize(text);

  if (format === 'secret-numbers') {
    const entropy = secretNumbersEntropy(normalized);

    return entropy
      ? { entropy, format, keypair: keypairFromEntropy(entropy, algorithm), ok: true }
      : { ok: false, reason: 'bad_checksum' };
  }

  if (format === 'family-seed') {
    const decoded = decodeFamilySeed(normalized);

    return decoded
      ? {
          entropy: decoded.entropy,
          format,
          keypair: keypairFromEntropy(decoded.entropy, decoded.algorithm),
          ok: true,
        }
      : { ok: false, reason: 'bad_checksum' };
  }

  if (format === 'mnemonic') {
    const mnemonic = normalized.toLowerCase();

    return validateMnemonic(mnemonic, wordlist)
      ? { format, keypair: mnemonicKeypair(mnemonic, mnemonicPassphrase), ok: true }
      : { ok: false, reason: 'bad_words' };
  }

  return { ok: false, reason: 'unknown_format' };
};
