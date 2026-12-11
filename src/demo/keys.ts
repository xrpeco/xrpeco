import { sha256 } from 'xrp-dev/crypto';
import { Wallet } from 'xrp-dev/wallet';
import { exportBackup } from '../xrpl/backup.ts';
import { utf8 } from '../xrpl/hex.ts';
import { keypairFromEntropy } from '../xrpl/keys.ts';
import {
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  RELIEF_KEEPER,
  RELIEF_PROXY,
} from './scenario.ts';

// Testnet only. One secret (RELIEF_DEMO_SEED) derives every demo account, so rotating it rotates them all.
// The addresses stay public in scenario.ts; a seed that derives other addresses is refused, not silently used.
export const RELIEF_ROLES: ReadonlyArray<readonly [role: string, address: string]> = [
  ['issuer', RELIEF_ISSUER],
  ['keeper', RELIEF_KEEPER],
  ['proxy', RELIEF_PROXY],
  ...DONOR_LAYERS.map((donor) => [donor.id, donor.wallet] as const),
  ...MOCK_HOUSEHOLDS.map((household) => [household.id, household.wallet] as const),
];

// The mock municipality's resident register, which issues residence credentials (src/identity/residence.ts). Not
// pinned either: it holds no money.
export const JUMIN_ROLE = 'jumin';

// The 2-of-3 SignerList keys (docs/architecture.md). On testnet the seed derives all three; in production each lives
// with its own party. Not pinned: signers need no funds.
export const COSIGNERS = {
  // The string stays as it is: it derives this signer's key (reliefSeed), which the SignerList on the ledger names.
  oracle: 'cosign-oracle',
  reviewer: 'cosign-reviewer',
  server: 'cosign-server',
} as const;

/** Signatures that must be on an issuer transaction once the SignerList is set: SignerQuorum, every signer weighing 1. */
export const COSIGN_QUORUM = 2;

const UNPINNED: ReadonlySet<string> = new Set([JUMIN_ROLE, ...Object.values(COSIGNERS)]);

const roleEntropy = (master: string, role: string) =>
  sha256(utf8(`xrp.eco/relief\n${master}\n${role}`)).slice(0, 16);

/**
 * The preimage of one grant's claim code, from the same secret as the accounts and the grant's own ledger facts (`key`:
 * donor, resident hash, CancelAfter). Secret, so nobody can compute it from the ledger; derived, so the server can hand
 * it out again when the browser that made the escrow is gone.
 */
export const claimPreimage = (master: string, key: string) =>
  sha256(utf8(`xrp.eco/relief-claim\n${master}\n${key}`));

export const reliefSeed = (master: string, role: string) =>
  exportBackup(roleEntropy(master, role), 'ed25519', 'family-seed');

const pinned = (role: string) => RELIEF_ROLES.find(([name]) => name === role)?.[1];

export const reliefWallet = (master: string, role: string) => {
  const wallet = Wallet.fromSeed(reliefSeed(master, role));
  const expected = UNPINNED.has(role) ? wallet.address : pinned(role);

  if (wallet.address !== expected) {
    wallet.destroy();
    throw new Error(`RELIEF_DEMO_SEED does not derive the ${role} account in scenario.ts.`);
  }

  return wallet;
};

/** The resident register's address from the seed, or null without one. Only the address leaves; the key is wiped. */
export const registerAddress = (master: string | undefined) => {
  const wallet = master ? reliefWallet(master, JUMIN_ROLE) : null;
  const address = wallet?.address ?? null;

  wallet?.destroy();

  return address;
};

/** The same key as `reliefWallet`, as raw keys for the signatures xrp-dev's Wallet refuses (src/xrpl/keys.ts). */
export const reliefKeypair = (master: string, role: string) => {
  const keypair = keypairFromEntropy(roleEntropy(master, role), 'ed25519');

  if (!UNPINNED.has(role) && keypair.address !== pinned(role)) {
    keypair.privateKey.fill(0);
    throw new Error(`RELIEF_DEMO_SEED does not derive the ${role} account in scenario.ts.`);
  }

  return keypair;
};

/** The cosigners' addresses, in the order the SignerList lists them. */
export const cosignerAddresses = (master: string) =>
  Object.values(COSIGNERS).map((role) => {
    const keypair = reliefKeypair(master, role);
    keypair.privateKey.fill(0);

    return keypair.address;
  });

/** The issuer's SignerList members. Refuses a seed that does not derive the pinned issuer: the list would be another's. */
export const issuerCosigners = (master: string) => {
  reliefKeypair(master, 'issuer').privateKey.fill(0);

  return cosignerAddresses(master);
};
