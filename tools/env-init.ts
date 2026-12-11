/* eslint-disable no-console -- a command-line tool whose output is the report */
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { exportBackup } from '../src/xrpl/backup.ts';
import { initEnv } from './secrets.ts';

// `vp run env:init`: writes `.env` from env.example with no Cloudflare account. Missing keys are added, empty secrets
// get 32 random bytes, Turnstile gets Cloudflare's always-pass test keys, and the faucet and the verifier each get a
// new testnet account of their own; a value already there is kept.

const current = existsSync('.env') ? readFileSync('.env', 'utf8') : undefined;

const { added, filled, text } = initEnv(readFileSync('env.example', 'utf8'), current, {
  faucetSeed: () =>
    exportBackup(crypto.getRandomValues(new Uint8Array(16)), 'ed25519', 'family-seed'),
  random: () => randomBytes(32).toString('hex'),
});

writeFileSync('.env', text, { mode: 0o600 });

console.log(current === undefined ? 'Created .env from env.example.' : 'Updated .env.');

if (added.length > 0) {
  console.log(`Added: ${added.join(', ')}`);
}

if (filled.length > 0) {
  console.log(`Filled: ${filled.join(', ')}`);
}
