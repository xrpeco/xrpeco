import { expect, test } from 'vite-plus/test';
import { detectBackup, exportBackup, parseBackup } from '../backup.ts';
import { type KeyAlgorithm, keypairFromEntropy } from '../keys.ts';

const entropy = Uint8Array.from({ length: 16 }, (_, i) => i * 13 + 5);
const secpAddress = keypairFromEntropy(entropy, 'secp256k1').address;
const edAddress = keypairFromEntropy(entropy, 'ed25519').address;
const abandon = `${'abandon '.repeat(11)}about`;

test.each<[KeyAlgorithm, 'secret-numbers' | 'family-seed']>([
  ['secp256k1', 'secret-numbers'],
  ['secp256k1', 'family-seed'],
  ['ed25519', 'family-seed'],
])('%s %s round-trips to the same address', (algorithm, format) => {
  const text = exportBackup(entropy, algorithm, format);
  expect(detectBackup(text)).toBe(format);
  const parsed = parseBackup(text, { algorithm });
  expect(parsed).toMatchObject({ entropy, format, ok: true });
  expect(parsed.ok && parsed.keypair.address).toBe(
    algorithm === 'secp256k1' ? secpAddress : edAddress,
  );
});

test('refuses to export an ed25519 key as secret numbers', () => {
  expect(() => exportBackup(entropy, 'ed25519', 'secret-numbers')).toThrow(
    'Ed25519 keys cannot be exported as Secret Numbers.',
  );
});

test('secret numbers are 8 groups of 6 digits', () => {
  expect(exportBackup(entropy, 'secp256k1', 'secret-numbers')).toMatch(/^\d{6}( \d{6}){7}$/);
});

test('a mistyped secret number fails its checksum', () => {
  const text = exportBackup(entropy, 'secp256k1', 'secret-numbers');
  const typo = `${text.slice(0, 2)}${(Number(text[2]) + 1) % 10}${text.slice(3)}`;
  expect(parseBackup(typo)).toEqual({ ok: false, reason: 'bad_checksum' });
});

test('accepts full-width digits, ideographic spaces and line breaks', () => {
  const text = exportBackup(entropy, 'secp256k1', 'secret-numbers');

  const fullWidth = text
    .replaceAll(/\d/g, (digit) => String.fromCharCode(digit.charCodeAt(0) + 0xfe_e0))
    .replaceAll(' ', '\u3000');

  const parsed = parseBackup(`\n ${fullWidth.slice(0, 27)}\n${fullWidth.slice(28)} `);
  expect(parsed.ok && parsed.keypair.address).toBe(secpAddress);
});

test('a corrupted family seed fails its checksum', () => {
  const seed = exportBackup(entropy, 'secp256k1', 'family-seed');
  const corrupt = `${seed.slice(0, -1)}${seed.endsWith('a') ? 'b' : 'a'}`;
  expect(parseBackup(corrupt)).toEqual({ ok: false, reason: 'bad_checksum' });
});

// Expected values from xrpl.js 5.3.0 `Wallet.fromMnemonic(words).classicAddress`. Upper case and ideographic
// spaces check the input is normalized first.
test.each([
  [abandon.toUpperCase().replaceAll(' ', '\u3000'), 'rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3'],
  [`${'abandon '.repeat(23)}art`, 'rKxpJQ6hLWYbo7p1oo7WHjrcrRFv1TUQeC'],
])('a BIP39 test mnemonic derives the xrpl.js address %#', (words, address) => {
  const parsed = parseBackup(words);
  expect(parsed).toMatchObject({ format: 'mnemonic', ok: true });
  expect(parsed.ok && parsed.keypair.address).toBe(address);
});

test('a passphrase changes the mnemonic account', () => {
  const parsed = parseBackup(abandon, { mnemonicPassphrase: 'TREZOR' });
  expect(parsed.ok).toBe(true);
  expect(parsed.ok && parsed.keypair.address).not.toBe('rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3');
});

test('an unknown or misplaced word is rejected', () => {
  expect(parseBackup(abandon.replace('about', 'xrpeco'))).toEqual({
    ok: false,
    reason: 'bad_words',
  });
  expect(parseBackup(abandon.replace('about', 'abandon'))).toEqual({
    ok: false,
    reason: 'bad_words',
  });
});

test('anything else is an unknown format', () => {
  expect(detectBackup('hello world')).toBeNull();
  expect(parseBackup('rHsMGQEkVNJmpGWs8XUBoTBiAAbwxZN5v3')).toEqual({
    ok: false,
    reason: 'unknown_format',
  });
  expect(parseBackup('123456 123456')).toEqual({ ok: false, reason: 'unknown_format' });
});
