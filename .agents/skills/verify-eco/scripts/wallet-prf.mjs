#!/usr/bin/env node
// Creates (or imports) an xrp.eco wallet in a real Chromium page through a CDP virtual authenticator with PRF,
// then unlocks it again ("Show backup") to prove the PRF key derivation round-trips.
//
//   node .agents/skills/verify-eco/scripts/wallet-prf.mjs <BASE_URL> [--import <family seed>] [--out <dir>]
//
// Run it from the repo root (it uses the repo's playwright). Prints the wallet address, saves wallet.png and
// storage.json (cookies + localStorage incl. `eco:wallet`) into --out. The virtual authenticator lives only as long
// as this browser, so the saved wallet cannot sign after the script exits: drive follow-up steps inside this script
// or with a CDP session that adds its own authenticator. Only localhost URLs are accepted.

import { mkdirSync, writeFileSync } from 'node:fs';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const baseUrl = args[0];
const flag = (name) => {
  const index = args.indexOf(name);
  return index === -1 ? undefined : args[index + 1];
};
const seed = flag('--import');
const out = flag('--out') ?? '.';
const target = baseUrl ? new URL(baseUrl) : undefined;
// :5173 is the integrator's own dev server; only instances started by verify-eco.sh are driven.
if (!target || !['localhost', '127.0.0.1'].includes(target.hostname) || target.port === '5173') {
  console.error('usage: wallet-prf.mjs <http://localhost:PORT> [--import <seed>] [--out <dir>]');
  process.exit(2);
}
mkdirSync(out, { recursive: true });

const browser = await chromium.launch();
try {
  const context = await browser.newContext({ locale: 'en-US' });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: {
      automaticPresenceSimulation: true,
      hasPrf: true,
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      protocol: 'ctap2',
      transport: 'internal',
    },
  });

  await page.goto(`${baseUrl}/wallet`);
  await page.evaluate(() => localStorage.setItem('fbtee:locale', 'en-US'));
  await page.reload();
  // A click before hydration does nothing; dev compiles modules on first load. `networkidle` is no signal here
  // (live streams keep the network busy), so wait until React has attached its props to the buttons.
  await page.waitForFunction(
    () => {
      const button = document.querySelector('main button');
      return Boolean(button) && Object.keys(button).some((key) => key.startsWith('__reactProps'));
    },
    undefined,
    { timeout: 60_000 },
  );

  if (seed) {
    await page.getByRole('radio', { name: 'Restore from a backup (new or lost phone)' }).check();
    await page.locator('#backup-text').fill(seed);
    await page.getByRole('button', { name: 'Restore wallet' }).click();
  } else {
    await page.getByRole('button', { name: 'Create wallet' }).click();
  }
  // A new wallet shows its backup once; an import goes straight to the wallet card.
  const wroteIt = page.getByRole('button', { name: 'I wrote it down' });
  const shown = page.getByRole('button', { name: /Show backup/ });
  await wroteIt.or(shown).first().waitFor({ timeout: 30_000 });
  if (await wroteIt.isVisible()) {
    await page.getByRole('checkbox').check();
    await wroteIt.click();
  }

  const stored = JSON.parse((await page.evaluate(() => localStorage.getItem('eco:wallet'))) ?? 'null');
  if (!stored?.address) throw new Error('no eco:wallet in localStorage after the ceremony');

  // Unlock again: a second PRF assertion must derive the same key, or the app throws.
  await shown.click();
  await page.getByRole('button', { name: 'Hide' }).waitFor({ timeout: 30_000 });

  const { credentials } = await cdp.send('WebAuthn.getCredentials', { authenticatorId });
  await page.screenshot({ fullPage: true, path: `${out}/wallet.png` });
  writeFileSync(`${out}/storage.json`, JSON.stringify(await context.storageState(), null, 2));
  console.log(`PASS wallet ${stored.kind} ${stored.address} (credentials on authenticator: ${credentials.length})`);
  console.log('PASS unlock (Show backup) re-derived the key from PRF');
} finally {
  await browser.close();
}
