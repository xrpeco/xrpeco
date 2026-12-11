import { readFileSync } from 'node:fs';
import { Wallet } from 'xrp-dev/wallet';
import { users } from '../../../db/demo/data.ts';
import { conditionOf } from '../../../src/xrpl/condition.ts';
import { fromHex } from '../../../src/xrpl/hex.ts';
import { type Device, type Flow, indexBoxLedger, type Studio } from './studio.ts';

const RPC = 'https://s.altnet.rippletest.net:51234';
const SONAE_BOX = 'kumamoto-sonae';
const MATCH_BOX = 'hokkaido-winter';
const SEED_WALLETS_URL = new URL('../../../.void/seed-wallets.json', import.meta.url);

type SeedWallets = {
  preimages: Record<string, string>;
  wallets: Record<string, string>;
};

const loadSeedWallets = (): SeedWallets =>
  // SAFETY: `.void/seed-wallets.json` is written by `db/demo/wallets.ts` with `wallets` and `preimages` maps.
  JSON.parse(readFileSync(SEED_WALLETS_URL, 'utf8')) as SeedWallets;

const organizer = users.find((entry) => entry.data.username === 'organizer')!;

const testnetRpc = async <T>(
  method: string,
  params: Record<string, boolean | number | string>,
): Promise<T> => {
  const reply = await fetch(RPC, {
    body: JSON.stringify({ method, params: [params] }),
    headers: { 'content-type': 'application/json' },
    method: 'POST',
  });
  const body = (await reply.json()) as { result: T };

  return body.result;
};

// Imports a seed wallet into the browser's passkey-encrypted storage off camera so the seed is never filmed or logged.
const importSeedWallet = async (studio: Studio, device: Device, name: string): Promise<string> =>
  studio.off(async () => {
    const seed = loadSeedWallets().wallets[name];

    if (!seed) {
      throw new Error(`no seed wallet named ${name} in .void/seed-wallets.json`);
    }

    const { page } = device;
    await studio.open(page, '/wallet');
    await page.getByRole('radio', { name: 'Restore from a backup (new or lost phone)' }).check();
    await page.locator('#backup-text').fill(seed);
    await page.getByRole('button', { name: 'Restore wallet' }).click();
    await page.getByRole('button', { name: /Show backup/ }).waitFor({ timeout: 60_000 });
    const stored = await page.evaluate(() => localStorage.getItem('eco:wallet'));

    if (!stored) {
      throw new Error(`no wallet in storage after importing ${name}`);
    }

    // SAFETY: the wallet record written by src/xrpl/walletStore.ts always includes `address`.
    const { address } = JSON.parse(stored) as { address: string };

    return address;
  });

const seedAddressAndCondition = (name: string) => {
  const keys = loadSeedWallets();
  const seed = keys.wallets[name];
  const preimageHex = keys.preimages[name];

  if (!seed || !preimageHex) {
    throw new Error(`missing seed or preimage for ${name} in .void/seed-wallets.json`);
  }

  const wallet = Wallet.fromSeed(seed);
  const { address } = wallet;
  wallet.destroy();

  return { address, condition: conditionOf(fromHex(preimageHex)).condition };
};

const countMatchingEscrows = async (account: string, condition: string): Promise<number> => {
  const result = await testnetRpc<{
    account_objects?: Array<{ Condition?: string; Destination?: string }>;
  }>('account_objects', {
    account,
    ledger_index: 'validated',
    type: 'escrow',
  }).catch(() => ({ account_objects: [] }));

  return (result.account_objects ?? []).filter(
    (entry) => entry.Destination === account && entry.Condition === condition,
  ).length;
};

// Every validated transaction of `type` sent by `account`: a Batch's inner transactions carry no hash on the page.
const hashesOf = async (account: string, type: string): Promise<Array<string>> => {
  const reply = await testnetRpc<{
    transactions?: Array<{
      hash?: string;
      tx_json?: { TransactionType: string };
      validated: boolean;
    }>;
  }>('account_tx', { account, api_version: 2, limit: 40 });

  return (reply.transactions ?? []).flatMap((entry) =>
    entry.validated && entry.tx_json?.TransactionType === type && entry.hash ? [entry.hash] : [],
  );
};

// Ensures a SONAE box holds at least `needed` escrows so collecting submits a real Batch INDEPENDENT (needs >= 2).
const ensureMinEscrows = async (studio: Studio, boxId: string, needed: number) => {
  const { address, condition } = seedAddressAndCondition(boxId);
  let count = await studio.off(() => countMatchingEscrows(address, condition));

  while (count < needed) {
    await studio.off(async () => {
      const pledger = await studio.device(`pledger-${count + 1}`);
      const pledgerAddress = await studio.createWallet(pledger);
      await studio.fund(pledgerAddress);
      await studio.open(pledger.page, `/c/${boxId}`);
      await pledger.page.getByRole('textbox', { name: 'Amount in XRP' }).fill('2');
      const submit = pledger.page.getByRole('button', { name: 'Deposit in escrow' });
      await submit.waitFor();
      await pledger.page.waitForFunction(
        () => {
          const btn = [...document.querySelectorAll('button')].find((el) =>
            el.textContent?.includes('Deposit in escrow'),
          );

          return Boolean(btn && !btn.disabled);
        },
        undefined,
        { timeout: 90_000 },
      );
      await submit.click();
      await pledger.page
        .locator('li', { has: pledger.page.getByText('You', { exact: true }) })
        .filter({ has: pledger.page.getByRole('link', { name: 'Receipt' }) })
        .first()
        .waitFor({ timeout: 120_000 });
    });

    count = await studio.off(() => countMatchingEscrows(address, condition));
  }
};

const parseReleasedCount = async (device: Device): Promise<number> => {
  const text = await device.page
    .getByText(/Released so far:\s*(at least\s*)?\d+/)
    .first()
    .textContent();
  const match = text?.match(/Released so far:\s*(?:at least\s*)?(\d+)/);

  return match ? Number(match[1]) : 0;
};

export const flows: Array<Flow> = [
  {
    name: 'sonae-pledge',
    title: 'Pledging XRP to a SONAE disaster fund (EscrowCreate)',
    run: async (studio) => {
      await studio.card('Pledging XRP to a SONAE disaster fund', [
        'A donor locks 3 XRP in escrow on Kumamoto SONAE under its quake condition.',
        'EscrowCreate keeps the funds in the donor’s escrow until a qualifying quake or refund date.',
      ]);
      const donor = await studio.device('donor');
      const address = await studio.createWallet(donor);
      await studio.fund(address);

      await studio.show(donor, `/c/${SONAE_BOX}`);
      await donor.page
        .getByRole('heading', { name: /^Held in escrow:/ })
        .waitFor({ timeout: 60_000 });
      await studio.fill(donor.page.getByRole('textbox', { name: 'Amount in XRP' }), '3');
      await studio.click(donor.page.getByRole('button', { name: 'Deposit in escrow' }), 1);

      const myRow = donor.page
        .locator('li', { has: donor.page.getByText('You', { exact: true }) })
        .filter({ has: donor.page.getByRole('link', { name: 'Receipt' }) })
        .first();
      await myRow.waitFor({ timeout: 120_000 });
      await myRow.evaluate((node) => node.scrollIntoView({ block: 'center' }));
      await studio.hold(2.5);

      const receipt = myRow.getByRole('link', { name: 'Receipt' });
      const hash = (await receipt.getAttribute('href'))?.split('/').pop() ?? '';

      if (!hash) {
        throw new Error('no Receipt tx hash on the new SONAE escrow row');
      }

      await studio.explorer(donor, hash, 'SONAE pledge EscrowCreate with quake condition');
    },
  },
  {
    name: 'sonae-release',
    title: 'Testnet drill release and collecting SONAE escrows (Batch of EscrowFinish)',
    run: async (studio) => {
      await studio.card('Releasing a SONAE disaster fund (testnet drill)', [
        'The signed-in organizer unlocks the box with its wallet, then collects every held escrow.',
        'One Batch (INDEPENDENT) submits an EscrowFinish for each pledged deposit.',
      ]);

      await ensureMinEscrows(studio, SONAE_BOX, 2);

      const boxDevice = await studio.device('organizer');
      await studio.signIn(boxDevice, organizer.email, organizer.password);
      const boxAddress = await importSeedWallet(studio, boxDevice, SONAE_BOX);

      await studio.show(boxDevice, `/c/${SONAE_BOX}`);
      await boxDevice.page
        .getByRole('heading', { name: /^Held in escrow:/ })
        .waitFor({ timeout: 60_000 });
      await studio.hold(1.5);

      await studio.click(
        boxDevice.page.getByRole('button', { name: 'Release as a demo (testnet only)' }),
        1.5,
      );
      await boxDevice.page
        .getByRole('status')
        .filter({ hasText: 'Released:' })
        .waitFor({ timeout: 60_000 });
      const collectButton = boxDevice.page.getByRole('button', {
        name: 'Collect the released donations',
      });
      await collectButton.waitFor({ timeout: 60_000 });
      await studio.hold(1.5);

      await studio.click(collectButton, 1);
      const collectedHeading = boxDevice.page.getByRole('heading', { name: /^Collected / });
      await collectedHeading.waitFor({ timeout: 120_000 });
      await boxDevice.page
        .getByText('Every deposit has been released to the organizer.')
        .waitFor({ timeout: 120_000 });
      await collectedHeading.scrollIntoViewIfNeeded();
      await studio.hold(2.5);

      const collectResult = boxDevice.page.locator('[aria-live="polite"]', {
        has: collectedHeading,
      });
      const receiptLinks = collectResult.locator('a[href^="/tx/"]');
      const innerCount = await receiptLinks.count();

      if (innerCount < 2) {
        throw new Error(
          `expected at least 2 collected inner EscrowFinish receipts, got ${innerCount}`,
        );
      }

      const innerHashes: Array<string> = [];

      for (let i = 0; i < innerCount; i++) {
        const href = await receiptLinks.nth(i).getAttribute('href');
        const hash = href?.split('/').pop();

        if (hash) {
          innerHashes.push(hash);
        }
      }

      const batchHash = await studio.off(() => studio.newestTx(boxAddress, 'Batch'));
      await studio.explorer(
        boxDevice,
        batchHash,
        'Batch (INDEPENDENT) collecting released SONAE escrows',
      );

      for (const [index, inner] of innerHashes.entries()) {
        await studio.explorer(
          boxDevice,
          inner,
          `inner EscrowFinish ${index + 1} of ${innerHashes.length}: a released pledge reaches the box`,
          'tesSUCCESS',
          3,
        );
      }

      // The donor figures under "In numbers" come from the index, which has not seen the Batch yet.
      await studio.off(() => indexBoxLedger(studio.base, boxAddress));

      await studio.show(boxDevice, `/c/${SONAE_BOX}`, 1.5);
      await boxDevice.page
        .getByText('Every deposit has been released to the organizer.')
        .waitFor({ timeout: 60_000 });
      await boxDevice.page
        .getByRole('heading', { name: 'In numbers' })
        .scrollIntoViewIfNeeded()
        .catch(() => undefined);
      await studio.hold(2.5);
    },
  },
  {
    name: 'match',
    title: 'Sponsor matching units and donor release (Batch of EscrowCreate + EscrowFinish)',
    run: async (studio) => {
      await studio.card('Matching gifts on a relief box', [
        'A sponsor locks 2 matching units of 2 XRP on Hokkaido Winter (Batch of EscrowCreate).',
        'A separate donor gives 2 XRP (Payment) and releases the oldest open matching unit on the box, from any sponsor (EscrowFinish).',
      ]);

      const sponsor = await studio.device('sponsor');
      const sponsorAddress = await studio.createWallet(sponsor);
      await studio.fund(sponsorAddress);

      const donor = await studio.device('donor');
      const donorAddress = await studio.createWallet(donor);
      await studio.fund(donorAddress);

      await studio.show(sponsor, `/c/${MATCH_BOX}`);
      const lockButton = sponsor.page.getByRole('button', { name: 'Lock matching units' });
      await lockButton.waitFor({ timeout: 60_000 });
      await studio.fill(sponsor.page.getByRole('textbox', { name: 'Amount per unit' }), '2');
      await studio.fill(sponsor.page.getByRole('spinbutton', { name: 'Number of units' }), '2');
      await studio.click(lockButton, 1);

      const lockBatchHash = await studio.off(() => studio.newestTx(sponsorAddress, 'Batch'));
      await sponsor.page.getByText(/A sponsor has locked/).waitFor({ timeout: 60_000 });
      await sponsor.page.getByRole('heading', { name: 'Matching gifts' }).scrollIntoViewIfNeeded();
      await studio.hold(2);
      await studio.explorer(
        sponsor,
        lockBatchHash,
        'sponsor Batch (ALL_OR_NOTHING) locking 2 matching units (EscrowCreate)',
      );
      const units = await studio.off(() => hashesOf(sponsorAddress, 'EscrowCreate'));

      if (units.length !== 2) {
        throw new Error(`expected 2 inner EscrowCreate units, got ${units.length}`);
      }

      for (const [index, unit] of units.entries()) {
        await studio.explorer(
          sponsor,
          unit,
          `inner EscrowCreate: matching unit ${index + 1} of 2`,
          'tesSUCCESS',
          3,
        );
      }

      await studio.show(donor, `/c/${MATCH_BOX}`);
      const releasedBefore = await parseReleasedCount(donor);
      const donateForm = donor.page.locator('form', {
        has: donor.page.getByRole('button', { name: /^Donate/ }),
      });
      await studio.fill(donateForm.getByRole('textbox', { name: 'Other amount in XRP' }), '2');
      await studio.click(donateForm.getByRole('button', { name: /^Donate 2 XRP$/ }), 1);
      const receipt = donor.page.getByRole('link', { name: 'View receipt' });
      await receipt.waitFor({ timeout: 120_000 });
      await studio.hold(1.5);
      const giftHash = (await receipt.getAttribute('href'))?.split('/').pop() ?? '';

      if (!giftHash) {
        throw new Error('no receipt hash after donor gift');
      }

      await studio.explorer(donor, giftHash, 'donor 2 XRP gift to Hokkaido Winter');

      await studio.show(donor, `/c/${MATCH_BOX}`, 1.5);
      const releaseButton = donor.page.getByRole('button', {
        name: /^Release the match for my gift of/,
      });
      await releaseButton.waitFor({ timeout: 120_000 });
      await studio.click(releaseButton, 1);

      const finishHash = await studio.off(() => studio.newestTx(donorAddress, 'EscrowFinish'));
      // The panel re-reads the box's history right after its own send, from a node that may not have the release yet,
      // and then keeps the old count; a reload reads it again.
      const releasedNow = donor.page.getByText(
        new RegExp(`Released so far:\\s*(at least\\s*)?${releasedBefore + 1}\\b`),
      );
      await studio.off(async () => {
        for (let tries = 0; ; tries++) {
          const shown = await releasedNow
            .waitFor({ timeout: 15_000 })
            .then(() => true)
            .catch(() => false);

          if (shown) {
            return;
          }

          if (tries >= 6) {
            throw new Error(`the match panel never showed Released so far: ${releasedBefore + 1}`);
          }

          await studio.open(donor.page, `/c/${MATCH_BOX}`);
        }
      });
      await donor.page.getByRole('heading', { name: 'Matching gifts' }).scrollIntoViewIfNeeded();
      await studio.hold(2);
      await studio.explorer(
        donor,
        finishHash,
        'donor EscrowFinish releasing one matching unit to Hokkaido Winter',
      );
    },
  },
];
