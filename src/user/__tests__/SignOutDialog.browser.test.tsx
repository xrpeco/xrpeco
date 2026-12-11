import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import SignOutDialog from '../SignOutDialog.tsx';

const signOut = vi.hoisted(() =>
  vi.fn<() => Promise<{ error: { status: number } | null }>>(async () => ({ error: null })),
);

vi.mock('@void/react', () => ({
  useRouter: () => ({ flushAll: () => {}, refresh: async () => {} }),
}));
vi.mock('react-fate', () => ({ useFateClient: () => ({}) }));
vi.mock('../AuthClient.ts', () => ({ default: { signOut } }));

const render = browserRender();

const WALLET = JSON.stringify({
  address: 'rG3xuDfP7FxDHg3pa9fzFN3rgvotVC5FVC',
  credentialId: 'passkey-1',
  kind: 'passkey',
  publicKey: `02${'A'.repeat(64)}`,
});

beforeEach(async () => {
  signOut.mockClear();
  // Re-saving the tool pages signed out fetches them; the test server has none.
  vi.spyOn(Cache.prototype, 'add').mockRejectedValue(new TypeError('Failed to fetch'));
  localStorage.setItem('fbtee:locale', 'en-US');
  render(null);
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en-US'));
  localStorage.setItem('eco:wallet', WALLET);
});

test('signing out keeps the wallet on this device unless removal is chosen', async () => {
  const onClose = vi.fn();
  const leave = vi.fn();
  render(<SignOutDialog leave={leave} onClose={onClose} />);

  await expect
    .element(page.getByRole('radio', { name: /Keep the wallet on this device/ }))
    .toBeChecked();
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();

  await vi.waitFor(() => expect(signOut).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(onClose).toHaveBeenCalledOnce());
  expect(leave).not.toHaveBeenCalled();
  expect(localStorage.getItem('eco:wallet')).toBe(WALLET);
});

test('a sign-out the server did not complete keeps the dialog open and says so', async () => {
  signOut.mockResolvedValueOnce({ error: { status: 500 } });
  const onClose = vi.fn();
  render(<SignOutDialog leave={() => {}} onClose={onClose} />);

  await page.getByRole('button', { name: 'Sign out', exact: true }).click();

  await expect.element(page.getByRole('alert').getByText(/you are still signed in/)).toBeVisible();
  expect(onClose).not.toHaveBeenCalled();
  await expect.element(page.getByRole('button', { name: 'Sign out', exact: true })).toBeEnabled();
});

test('removing the wallet waits for the backup confirmation, then clears it', async () => {
  const leave = vi.fn();
  render(<SignOutDialog leave={leave} onClose={() => {}} />);

  await page.getByRole('radio', { name: /Also remove the wallet/ }).click();
  const confirm = page.getByRole('button', { name: 'Sign out and remove' });
  await expect.element(confirm).toBeDisabled();

  await page
    .getByRole('checkbox', { name: 'I have saved the wallet backup somewhere safe.' })
    .click();
  await confirm.click();

  await vi.waitFor(() => expect(leave).toHaveBeenCalled());
  expect(signOut).toHaveBeenCalledOnce();
  expect(localStorage.getItem('eco:wallet')).toBeNull();
});
