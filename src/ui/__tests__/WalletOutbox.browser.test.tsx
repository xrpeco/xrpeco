import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { browserRender } from '../../test/browserRender.tsx';
import { fakeLedger } from '../../test/fakes.ts';
import WalletOutbox from '../WalletOutbox.tsx';

const online = vi.hoisted(() => ({ value: true }));

vi.mock('../../lib/useOnline.ts', () => ({ default: () => online.value }));
vi.mock('../../xrpl/network.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/network.ts')>()),
  useClient: () => fakeLedger({}).client,
  useNetwork: () => NETWORK_PRESETS['xrpl:testnet'],
}));

const PAYER = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';

const render = browserRender();

beforeEach(() => {
  localStorage.setItem('fbtee:locale', 'en-US');
  localStorage.setItem(
    'eco:outbox',
    JSON.stringify([
      {
        blob: '12',
        drops: '1500000',
        from: PAYER,
        hash: 'AB'.repeat(32),
        receivedAt: Date.now(),
        status: 'queued',
      },
    ]),
  );
});

// Pressing "Send now" offline did nothing visible; it now says why and that sending is automatic.
test('offline the outbox explains it cannot send now instead of offering a button that does nothing', async () => {
  online.value = false;
  render(<WalletOutbox address={PAYER} />);

  await expect
    .element(page.getByText('No signal, so these cannot be sent now.', { exact: false }))
    .toBeVisible();
  await expect.element(page.getByRole('button', { name: 'Send now' })).not.toBeInTheDocument();
  await expect.element(page.getByRole('button', { name: 'Show QR' })).toBeVisible();
});

test('online the outbox offers Send now', async () => {
  online.value = true;
  render(<WalletOutbox address={PAYER} />);

  await expect.element(page.getByRole('button', { name: 'Send now' })).toBeVisible();
});
