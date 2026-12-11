import * as v from 'valibot';
import { fromBase64Url, toBase64Url } from './hex.ts';

// TextEncoder, not hex.ts `utf8`: WebCrypto needs `Uint8Array<ArrayBuffer>`, which `utf8` does not promise.
const INFO = new TextEncoder().encode('xrp.eco/seal/v1');

const base64Url = (length?: number) =>
  v.pipe(
    v.string(),
    v.regex(/^[\w-]+$/),
    v.check((text) => length === undefined || text.length === length),
  );

export const sealedSecret = v.object({
  ciphertext: base64Url(),
  // 12 and 16 bytes in unpadded base64url.
  iv: base64Url(16),
  salt: base64Url(22),
});

export type SealedSecret = v.InferOutput<typeof sealedSecret>;

type Bytes = Uint8Array<ArrayBuffer>;

const sealingKey = async (prf: Bytes, salt: Bytes) =>
  crypto.subtle.deriveKey(
    { hash: 'SHA-256', info: INFO, name: 'HKDF', salt },
    await crypto.subtle.importKey('raw', prf, 'HKDF', false, ['deriveKey']),
    { length: 256, name: 'AES-GCM' },
    false,
    ['encrypt', 'decrypt'],
  );

export const sealSecret = async (prf: Bytes, secret: Bytes): Promise<SealedSecret> => {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));

  const ciphertext = await crypto.subtle.encrypt(
    { iv, name: 'AES-GCM' },
    await sealingKey(prf, salt),
    secret,
  );

  return {
    ciphertext: toBase64Url(new Uint8Array(ciphertext)),
    iv: toBase64Url(iv),
    salt: toBase64Url(salt),
  };
};

/** Rejects (AES-GCM tag mismatch) when `prf` is not the one the secret was sealed under. */
export const openSecret = async (prf: Bytes, sealed: SealedSecret) =>
  new Uint8Array(
    await crypto.subtle.decrypt(
      { iv: fromBase64Url(sealed.iv), name: 'AES-GCM' },
      await sealingKey(prf, fromBase64Url(sealed.salt)),
      fromBase64Url(sealed.ciphertext),
    ),
  );
