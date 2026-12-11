import { Wallet } from 'xrp-dev/wallet';

type VerifierEnv = { XRPL_VERIFIER_SEED?: string | undefined };

/**
 * The seed of xrpeco's verifier account (XRPL_VERIFIER_SEED): the issuer of the credentials only xrpeco may vouch
 * with (ECO_SENBAZURU) and an account xrp-ledger.toml lists. Kept apart from the faucet's key, which
 * holds money and is spent by anonymous requests.
 */
export const verifierSeed = (env: VerifierEnv): string | null => env.XRPL_VERIFIER_SEED ?? null;

/** The verifier's public address, or null when no seed is set. */
export const verifierAddress = (env: VerifierEnv): string | null => {
  const seed = verifierSeed(env);

  if (seed === null) {
    return null;
  }

  const wallet = Wallet.fromSeed(seed);
  const { address } = wallet;
  wallet.destroy();

  return address;
};
