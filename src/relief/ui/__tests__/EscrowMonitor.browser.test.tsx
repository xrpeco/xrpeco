import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../../test/browserRender.tsx';
import { ReturnBanner } from '../EscrowMonitor.tsx';

const render = browserRender();

test('asking the keeper when the ledger has nothing due says so and when the keeper returns on its own', async () => {
  render(<ReturnBanner outcome={{ keeper: 'none' }} />);

  await expect
    .element(page.getByText(/Nothing to return right now.*about 1 to 2 minutes/))
    .toBeVisible();
});

test('a partly failed keeper return still links the escrows it did return', async () => {
  const hash = 'A'.repeat(64);

  render(
    <ReturnBanner
      outcome={{ detail: 'global: tecNO_PERMISSION', hashes: [hash], keeper: 'failed' }}
    />,
  );

  await expect.element(page.getByText(/The keeper did not return it/)).toBeVisible();
  await expect.element(page.getByRole('link', { name: hash })).toBeVisible();
});
