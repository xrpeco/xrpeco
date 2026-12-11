import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { ClientError, NETWORK_PRESETS } from 'xrp-dev/client';
import { browserRender } from '../../test/browserRender.tsx';
import { fakeLedger } from '../../test/fakes.ts';
import Receivables from '../Receivables.tsx';

let reads = 0;

// Every read the list makes fails the way a rate-limited node does.
const failing = fakeLedger({
  account_objects: () => {
    reads += 1;
    throw new ClientError({ message: 'account_objects: HTTP 429', reason: 'http' });
  },
}).client;

vi.mock('../../xrpl/network.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/network.ts')>()),
  useClient: () => failing,
  useNetwork: () => NETWORK_PRESETS['xrpl:testnet'],
}));

const render = browserRender();

test('a failed ledger read shows the error with a retry instead of hiding the list', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');

  render(<Receivables address="rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh" />);

  await expect.element(page.getByText('The ledger could not be read.')).toBeVisible();
  const before = reads;
  await page.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => reads).toBeGreaterThan(before);
});
