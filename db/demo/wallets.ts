import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv } from 'node:util';
import * as v from 'valibot';
import { bytesToHex } from 'xrp-dev/crypto';
import { Wallet } from 'xrp-dev/wallet';
import { exportBackup } from '../../src/xrpl/backup.ts';
import { fromHex } from '../../src/xrpl/hex.ts';

// Testnet keys behind the sample data. `.void/` is gitignored, so every checkout makes its own set and no key is
// ever committed. Delete the file for a fresh set (then re-run `demo:seed` and `demo:seed:ledger`).
const SEED_KEYS_PATH = join(process.cwd(), '.void', 'seed-wallets.json');

const seedKeys = v.object({
  preimages: v.record(v.string(), v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/))),
  wallets: v.record(v.string(), v.string()),
});

/** Refuses anything but testnet: the sample accounts and escrows only make sense there. */
export const assertTestnet = () => {
  const network =
    process.env.XRPL_NETWORK ??
    (existsSync('.env') ? parseEnv(readFileSync('.env', 'utf8')).XRPL_NETWORK : undefined);

  if (network !== undefined && network !== 'xrpl:testnet') {
    throw new Error(`Sample data is testnet-only, but XRPL_NETWORK is ${network}.`);
  }
};

export const loadSeedKeys = (
  walletNames: ReadonlyArray<string>,
  preimageNames: ReadonlyArray<string>,
) => {
  const keys = existsSync(SEED_KEYS_PATH)
    ? v.parse(seedKeys, JSON.parse(readFileSync(SEED_KEYS_PATH, 'utf8')))
    : { preimages: {}, wallets: {} };

  const missingWallets = walletNames.filter((name) => !keys.wallets[name]);
  const missingPreimages = preimageNames.filter((name) => !keys.preimages[name]);

  for (const name of missingWallets) {
    keys.wallets[name] = exportBackup(
      crypto.getRandomValues(new Uint8Array(16)),
      'ed25519',
      'family-seed',
    );
  }

  for (const name of missingPreimages) {
    keys.preimages[name] = bytesToHex(crypto.getRandomValues(new Uint8Array(32)));
  }

  if (missingWallets.length > 0 || missingPreimages.length > 0) {
    mkdirSync(dirname(SEED_KEYS_PATH), { recursive: true });
    writeFileSync(SEED_KEYS_PATH, `${JSON.stringify(keys, null, 2)}\n`, { mode: 0o600 });
  }

  const wallet = (name: string) => Wallet.fromSeed(keys.wallets[name]);

  return {
    address: (name: string) => {
      const signer = wallet(name);
      const { address } = signer;

      signer.destroy();

      return address;
    },
    preimage: (name: string) => fromHex(keys.preimages[name]),
    wallet,
  };
};
