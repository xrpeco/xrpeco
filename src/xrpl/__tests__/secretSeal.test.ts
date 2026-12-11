import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { openSecret, sealedSecret, sealSecret } from '../secretSeal.ts';

const prf = new Uint8Array(32).fill(9);
const secret = Uint8Array.from({ length: 16 }, (_, i) => i);

test('a sealed secret opens with the same PRF output', async () => {
  const stored = JSON.stringify(await sealSecret(prf, secret));
  const sealed = v.parse(sealedSecret, JSON.parse(stored));
  expect(await openSecret(prf, sealed)).toEqual(secret);
});

test('a different PRF output cannot open it', async () => {
  const sealed = await sealSecret(prf, secret);
  await expect(openSecret(new Uint8Array(32).fill(8), sealed)).rejects.toThrow();
});

test('each seal uses a fresh salt and IV', async () => {
  const [a, b] = await Promise.all([sealSecret(prf, secret), sealSecret(prf, secret)]);
  expect(a.salt).not.toBe(b.salt);
  expect(a.iv).not.toBe(b.iv);
  expect(a.ciphertext).not.toBe(b.ciphertext);
});
