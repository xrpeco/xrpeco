import type { Device, Flow, Studio } from './studio.ts';

const BOX = 'amakusa-meals';
const BOX_B = 'ashikita-roofs';

// The receiving side: the box page traces one gift (`?tx=`) once its live ledger read lists it.
export const showGift = async (
  studio: Studio,
  device: Device,
  box: string,
  hash: string,
  seconds = 3,
) => {
  const trace = device.page.locator('#your-gift');
  await studio.off(async () => {
    await studio.open(device.page, `/c/${box}?tx=${hash}`);
    await trace.getByText(/is selected below/).waitFor({ timeout: 90_000 });
    await trace.scrollIntoViewIfNeeded();
  });
  studio.film(device.page);
  await studio.hold(seconds);
};

export const flows: Array<Flow> = [
  {
    name: 'donate-xrp',
    title: 'Faucet and an XRP gift to a donation box (Payment)',
    run: async (studio) => {
      await studio.card('An XRP gift to a donation box', [
        'A visitor makes a passkey wallet, takes test XRP from the faucet, and gives 5 XRP.',
        'Payment from the visitor to the box account, with a gift memo.',
      ]);
      const donor = await studio.device('donor');
      const address = await studio.createWallet(donor);
      studio.film(donor.page);
      await studio.hold(1);
      await studio.click(donor.page.getByRole('button', { name: 'Get test XRP' }));
      await donor.page.getByText('Test XRP arrived in your wallet.').waitFor({ timeout: 120_000 });
      await studio.hold(1.5);
      await studio.explorer(
        donor,
        await studio.newestTx(address, 'Payment'),
        'faucet payment to the visitor',
      );

      await studio.show(donor, `/c/${BOX}`);
      const form = donor.page.locator('form', {
        has: donor.page.getByRole('button', { name: /^Donate/ }),
      });
      await studio.fill(form.getByRole('textbox', { name: 'Other amount in XRP' }), '5');
      await studio.click(form.getByRole('button', { name: /^Donate 5 XRP$/ }), 1);
      const receipt = donor.page.getByRole('link', { name: 'View receipt' });
      await receipt.waitFor({ timeout: 120_000 });
      await studio.hold(2);
      const hash = (await receipt.getAttribute('href'))?.split('/').pop() ?? '';
      await studio.click(receipt, 3);
      await studio.explorer(donor, hash, 'gift to the box');
    },
  },
  {
    name: 'give-batch',
    title: 'Give to two donation boxes in one atomic Batch (ALL_OR_NOTHING)',
    run: async (studio) => {
      await studio.card('Give to two boxes at once', [
        'A donor picks two relief boxes on /give, sets amounts and a guestbook message,',
        'and sends one atomic Batch (ALL_OR_NOTHING) containing both Payments.',
      ]);
      const donor = await studio.device('donor');
      const address = await studio.createWallet(donor);
      await studio.fund(address);

      await studio.show(donor, '/give', 1.5);
      const rowA = donor.page.locator('li', { has: donor.page.locator(`a[href="/c/${BOX}"]`) });
      const rowB = donor.page.locator('li', { has: donor.page.locator(`a[href="/c/${BOX_B}"]`) });
      const titleA = (await rowA.getByRole('checkbox').getAttribute('aria-label')) ?? BOX;
      const titleB = (await rowB.getByRole('checkbox').getAttribute('aria-label')) ?? BOX_B;
      await studio.click(rowA.getByRole('checkbox'), 0.5);
      await studio.fill(rowA.getByRole('textbox'), '2');
      await studio.click(rowB.getByRole('checkbox'), 0.5);
      await studio.fill(rowB.getByRole('textbox'), '3');
      await studio.fill(
        donor.page.getByRole('textbox', { name: 'Message for the guestbooks' }),
        'Stay warm and safe!',
      );
      await studio.click(donor.page.getByRole('button', { name: /^Give 5 XRP to 2 boxes$/ }), 1);

      const receipt = donor.page.getByRole('link', { name: 'Receipt' });
      await receipt.nth(1).waitFor({ timeout: 120_000 });
      await studio.hold(2);

      // The result list's order is the Batch's, not the page's, so each inner Payment is found by its box's title.
      const result = donor.page.locator('li', { has: receipt });
      const hashOf = async (title: string) =>
        (
          await result
            .filter({ hasText: title })
            .getByRole('link', { name: 'Receipt' })
            .getAttribute('href')
        )
          ?.split('/')
          .pop() ?? '';
      const [hashA, hashB] = [await hashOf(titleA), await hashOf(titleB)];

      const batchHash = await studio.off(() => studio.newestTx(address, 'Batch'));
      await studio.explorer(donor, batchHash, 'outer Batch (ALL_OR_NOTHING)');
      await studio.explorer(donor, hashA, `inner Payment of 2 XRP to ${BOX}`);
      await studio.explorer(donor, hashB, `inner Payment of 3 XRP to ${BOX_B}`);

      await showGift(studio, donor, BOX, hashA);
      await showGift(studio, donor, BOX_B, hashB);
    },
  },
  {
    name: 'hanko',
    title:
      'Mint a mutable stamp NFT and update it after a second gift (NFTokenMint + NFTokenModify)',
    run: async (studio) => {
      await studio.card('Collect and update a stamp NFT', [
        'A donor gives to a box, collects its mutable stamp NFT on /hanko (NFTokenMint),',
        'gives again to change the stamp state, and updates the NFT URI (NFTokenModify).',
      ]);
      const donor = await studio.device('donor');
      const address = await studio.createWallet(donor);
      await studio.fund(address);

      await studio.show(donor, `/c/${BOX}`, 1.5);
      const form1 = donor.page.locator('form', {
        has: donor.page.getByRole('button', { name: /^Donate/ }),
      });
      await studio.fill(form1.getByRole('textbox', { name: 'Other amount in XRP' }), '2');
      await studio.click(form1.getByRole('button', { name: /^Donate 2 XRP$/ }), 1);
      const receipt1 = donor.page.getByRole('link', { name: 'View receipt' });
      await receipt1.waitFor({ timeout: 120_000 });
      await studio.hold(1.5);
      const gift1Hash = (await receipt1.getAttribute('href'))?.split('/').pop() ?? '';
      await studio.explorer(donor, gift1Hash, 'first gift to earn a stamp');

      // The "Recorded on-chain" link unmounts when the book re-reads the ledger after the send, so the badge and
      // the button going away are the signals, and the hash comes from the ledger.
      await studio.show(donor, '/hanko', 2);
      await studio.click(donor.page.getByRole('button', { name: 'Get this stamp' }), 1);
      const collected = donor.page.getByText('Collected', { exact: true });
      await collected.waitFor({ timeout: 120_000 });
      await collected.scrollIntoViewIfNeeded();
      await studio.hold(2);
      const mintHash = await studio.off(() => studio.newestTx(address, 'NFTokenMint'));
      await studio.explorer(donor, mintHash, 'mint mutable stamp NFT (NFTokenMint)');

      await studio.show(donor, `/c/${BOX}`, 1.5);
      const form2 = donor.page.locator('form', {
        has: donor.page.getByRole('button', { name: /^Donate/ }),
      });
      await studio.fill(form2.getByRole('textbox', { name: 'Other amount in XRP' }), '3');
      await studio.click(form2.getByRole('button', { name: /^Donate 3 XRP$/ }), 1);
      const receipt2 = donor.page.getByRole('link', { name: 'View receipt' });
      await receipt2.waitFor({ timeout: 120_000 });
      await studio.hold(1.5);
      const gift2Hash = (await receipt2.getAttribute('href'))?.split('/').pop() ?? '';
      await studio.explorer(donor, gift2Hash, 'second gift to change stamp state');

      await studio.show(donor, '/hanko', 2);
      const update = donor.page.getByRole('button', { name: 'Update stamp' });
      await studio.click(update, 1);
      await update.waitFor({ state: 'detached', timeout: 120_000 });
      await collected.scrollIntoViewIfNeeded();
      await studio.hold(2);
      const modifyHash = await studio.off(() => studio.newestTx(address, 'NFTokenModify'));
      await studio.explorer(donor, modifyHash, 'update stamp NFT URI (NFTokenModify)');
    },
  },
];
