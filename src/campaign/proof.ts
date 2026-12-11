import { fetch } from 'void/client';
import { loginMessage } from 'xrp-dev/auth';
import type { Photo } from '../social/photo.ts';
import { ECO_APP } from '../xrpl/app.ts';
import { utf8 } from '../xrpl/hex.ts';
import { withWallet } from '../xrpl/wallet.ts';

/**
 * One passkey ceremony signs a fresh server challenge: what the campaign mutations take as proof. `name` binds the
 * signature to one action, so it cannot be spent on another.
 */
export const signProof = async (name?: string) => {
  const { challenge } = await fetch('/api/challenge');
  const message = loginMessage({ app: ECO_APP, challenge, name, origin: window.location.origin });

  return withWallet((signer) => ({
    challenge,
    publicKey: signer.publicKey,
    signature: signer.signMessage(utf8(message)),
  }));
};

// Non-2xx answers throw a FetchError, so a result here always carries the hash.
export const uploadPhoto = async (photo: Photo) =>
  (await fetch('/api/campaign-photo', { body: { photo: photo.base64 }, method: 'POST' })).hash;
