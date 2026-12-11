// Prints a new testnet account seed, as `XRPL_FAUCET_SEED` (the distribution account for `/api/faucet`) or under the
// name given as the first argument (`XRPL_VERIFIER_SEED`). Put it in `.env` (local) or `void secret put <name>`
// (deployed). The faucet funds its account from the public faucet on the first grant request, crons/_verifier.ts the
// verifier's.
import { Wallet } from 'xrp-dev/wallet';
import { exportBackup } from '../src/xrpl/backup.ts';

const name = process.argv[2] ?? 'XRPL_FAUCET_SEED';
const entropy = crypto.getRandomValues(new Uint8Array(16));
const seed = exportBackup(entropy, 'ed25519', 'family-seed');
const wallet = Wallet.fromSeed(seed);

process.stdout.write(`${name}=${seed}\n# address: ${wallet.address}\n`);

wallet.destroy();
