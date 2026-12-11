import type { ReactNode } from 'react';
import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import OfflineAccepted from '../OfflineAccepted.tsx';
import OfflineReadiness from '../OfflineReadiness.tsx';

vi.mock('@void/react', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ path: '/' }),
}));
vi.mock('../../lib/useOnline.ts', () => ({ default: () => true }));
vi.mock('../../lib/usePrefecture.ts', () => ({ default: () => ({ prefecture: null }) }));

const render = browserRender();

const row = (text: string) => page.getByRole('listitem').filter({ hasText: text });

// The state icons are aria-hidden, so before a wallet exists the row must not read as if one did.
test('before a wallet exists, the wallet row says so and screen readers hear each row as not yet done', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(null);
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en-US'));
  render(<OfflineReadiness />);

  await expect
    .element(row('No wallet on this device yet').getByText('Not yet:'))
    .toBeInTheDocument();
  await expect
    .element(row('Balance remembered for offline payments').getByText('Not yet:'))
    .toBeInTheDocument();
  await expect.element(page.getByText('Wallet created on this device')).not.toBeInTheDocument();
});

// Offline the shop sees only the signature: the payer's balance and whether the Ticket was already used stay unknown.
test('an accepted offline payment says the balance is unknown and names the per-payment cap', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(<OfflineAccepted capped>+5 XRP</OfflineAccepted>);

  await expect
    .element(
      page.getByText('The signature is valid. The balance is unknown until the network is back.'),
    )
    .toBeVisible();
  await expect
    .element(
      page.getByText('This app caps each payment without signal at 20 XRP', { exact: false }),
    )
    .toBeVisible();
});
