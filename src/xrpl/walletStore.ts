import * as v from 'valibot';
import { readStoredJson, storedAtom, useStored } from '../lib/storage.ts';
import { classicAddress } from './schemas.ts';
import { sealedSecret } from './secretSeal.ts';

// Which wallet this device holds, apart from the signing code in wallet.ts: the shell and most pages only ask whether
// there is one and its address, and should not load the keys, passkey and word-list code for that.
export const STORAGE_KEY = 'eco:wallet';

const address = classicAddress;
const publicKey = v.pipe(v.string(), v.regex(/^[0-9A-F]{66}$/i));
export const algorithm = v.picklist(['secp256k1', 'ed25519']);

// `passkey`: the key is derived from the passkey's PRF on every use. `sealed`: an imported or word-based key,
// encrypted under that PRF. Neither kind ever stores a key in the clear.
const storedWallet = v.variant('kind', [
  v.object({
    address,
    credentialId: v.pipe(v.string(), v.minLength(1)),
    kind: v.literal('passkey'),
    publicKey,
  }),
  v.object({
    address,
    algorithm,
    credentialId: v.pipe(v.string(), v.minLength(1)),
    format: v.picklist(['secret-numbers', 'family-seed', 'mnemonic']),
    kind: v.literal('sealed'),
    publicKey,
    sealed: sealedSecret,
  }),
]);

// Wallets saved before `kind` existed are passkey wallets.
const anyStoredWallet = v.union([
  storedWallet,
  v.pipe(
    // `kind: v.optional(v.never())`: a current record that fails its own branch must not pass as a legacy passkey wallet.
    v.object({
      address,
      credentialId: v.pipe(v.string(), v.minLength(1)),
      kind: v.optional(v.never()),
      publicKey,
    }),
    v.transform(({ address, credentialId, publicKey }) => ({
      address,
      credentialId,
      kind: 'passkey' as const,
      publicKey,
    })),
  ),
]);

export type StoredWallet = v.InferOutput<typeof storedWallet>;

export const readWallet = () => readStoredJson(STORAGE_KEY, v.nullable(anyStoredWallet), null);

const walletAtom = storedAtom<StoredWallet | null>(STORAGE_KEY, v.nullable(anyStoredWallet), null);

export const useWallet = (): StoredWallet | null => useStored(walletAtom);
