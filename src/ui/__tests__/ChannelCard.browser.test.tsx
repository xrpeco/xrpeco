import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { browserRender } from '../../test/browserRender.tsx';
import { fakeLedger } from '../../test/fakes.ts';
import type { StoredWallet } from '../../xrpl/walletStore.ts';
import { ChannelCard } from '../ChannelCard.tsx';

vi.mock('../../xrpl/network.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/network.ts')>()),
  useClient: () => fakeLedger({}).client,
  useNetwork: () => NETWORK_PRESETS['xrpl:testnet'],
}));

const PAYER = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const SHOP = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';

const wallet: StoredWallet = {
  address: PAYER,
  credentialId: 'id',
  kind: 'passkey',
  publicKey: '02',
};

const render = browserRender();

// A channel another wallet opened, with neither CancelAfter nor Expiration, still needs a way to close it.
test('the payer can close a channel that has no end date', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  localStorage.setItem(
    'eco:paychan',
    JSON.stringify([
      {
        account: PAYER,
        amount: '10000000',
        balance: '0',
        cachedAt: Math.floor(Date.now() / 1000),
        channelId: 'AB'.repeat(32),
        destination: SHOP,
        publicKey: `ED${'CD'.repeat(32)}`,
        settleDelay: 3 * 86_400,
      },
    ]),
  );

  render(<ChannelCard wallet={wallet} />);

  await expect.element(page.getByRole('button', { name: 'Close / reclaim' })).toBeVisible();
});

test('the partner address can be filled from a scanned code', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(<ChannelCard wallet={wallet} />);

  await page.getByText('Open a prepaid channel (while online)').click();
  await page.getByRole('textbox', { name: 'Paste a code' }).fill(`xrpl:${SHOP}`);
  await page.getByRole('button', { name: 'Read' }).click();

  await expect
    .element(page.getByRole('textbox', { name: 'Partner address (r…)' }))
    .toHaveValue(SHOP);
});

// A signed claim counts against the channel at once, so a claim the shop never scanned must stay visible and re-showable.
test('a signed claim the ledger has not seen yet can be shown again', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  localStorage.setItem(
    'eco:paychan',
    JSON.stringify([
      {
        account: PAYER,
        amount: '10000000',
        balance: '0',
        cachedAt: Math.floor(Date.now() / 1000),
        channelId: 'AB'.repeat(32),
        destination: SHOP,
        publicKey: `ED${'CD'.repeat(32)}`,
        settleDelay: 3 * 86_400,
      },
    ]),
  );
  localStorage.setItem('eco:paychan-sent', JSON.stringify({ ['AB'.repeat(32)]: '3000000' }));
  localStorage.setItem(
    'eco:paychan-last-claim',
    JSON.stringify({ ['AB'.repeat(32)]: { deltaDrops: '3000000', qr: 'claim-qr-text' } }),
  );

  render(<ChannelCard wallet={wallet} />);
  await page.getByRole('button', { name: 'Show the last code again' }).click();

  await expect
    .element(page.getByRole('img', { name: 'Signed payment channel claim QR code' }))
    .toBeVisible();
});

// The last remembered spendable balance is 22 XRP; the channel's own reserve comes out of it too.
test('the deposit never defaults above what the wallet can spend, and a larger one cannot be opened', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  localStorage.setItem('eco:spendable', JSON.stringify({ at: Date.now(), drops: '22000000' }));
  render(<ChannelCard wallet={wallet} />);

  await page.getByText('Open a prepaid channel (while online)').click();
  const deposit = page.getByRole('textbox', { name: 'XRP to lock in channel' });
  await expect.element(deposit).toHaveValue('21');

  await deposit.fill('50');
  await expect.element(page.getByText(/Not enough spendable XRP/)).toBeVisible();
  await page.getByRole('textbox', { name: 'Partner address (r…)' }).fill(SHOP);
  await expect.element(page.getByRole('button', { name: 'Open channel' })).toBeDisabled();
});
