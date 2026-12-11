import type { ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import SignUpPage from '../../../pages/signup.tsx';
import { TURNSTILE_TOKEN_HEADER } from '../../lib/turnstile.ts';
import { browserRender } from '../../test/browserRender.tsx';
import { turnstile } from '../../test/turnstile.ts';

const addPasskey = vi.hoisted(() => vi.fn());

vi.mock('@void/react', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
  useRouter: () => ({ flushAll: () => {}, visit: async () => {} }),
  useShared: () => ({ emailVerification: false, turnstileSiteKey: 'site-key' }),
}));
vi.mock('nuqs', () => ({ useQueryState: () => [null] }));
vi.mock('../AuthClient.ts', () => ({ default: { passkey: { addPasskey } } }));

const render = browserRender();

beforeEach(async () => {
  addPasskey.mockReset();
  localStorage.setItem('fbtee:locale', 'en-US');
  render(null);
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en-US'));
});

const fillIn = async () => {
  await page.getByRole('textbox', { name: 'Email' }).fill('taro@example.jp');
  await page.getByRole('textbox', { name: 'Name' }).fill('Taro Yamada');
};

const button = () => page.getByRole('button', { name: 'Create account with a passkey' });

const press = async () => {
  button().element().focus();
  await userEvent.keyboard('{Enter}');
};

// The check is still running (Cloudflare has not answered) when the form is already filled in.
test('while the human check runs, the sign-up button stays reachable, says why it waits, and starts nothing', async () => {
  turnstile().next = 'wait';
  render(<SignUpPage />);

  // Not filled in: an ordinary disabled button.
  await expect.element(button()).toBeDisabled();

  await fillIn();

  await expect.element(button()).toHaveAttribute('aria-disabled', 'true');
  await expect.element(button()).not.toHaveAttribute('disabled');
  await expect.element(button()).toHaveAccessibleDescription(/Running the human check/);

  await press();
  expect(document.activeElement).toBe(button().element());
  await expect.element(page.getByRole('status')).toHaveTextContent('Running the human check…');
  expect(addPasskey).not.toHaveBeenCalled();
});

test('once the check passes the button sends its token; a token the server refuses starts a new check', async () => {
  const outcome = turnstile();
  addPasskey.mockResolvedValue({ data: {} });
  render(<SignUpPage />);
  await fillIn();

  await expect.element(button()).not.toHaveAttribute('aria-disabled');
  await expect.element(button()).not.toHaveAccessibleDescription();

  addPasskey.mockResolvedValueOnce({ error: { code: 'TURNSTILE_FAILED' } });
  outcome.next = 'wait';
  await press();
  await vi.waitFor(() =>
    expect(addPasskey).toHaveBeenCalledWith(
      expect.objectContaining({
        fetchOptions: {
          headers: expect.objectContaining({ [TURNSTILE_TOKEN_HEADER]: 'token-1' }),
        },
      }),
    ),
  );
  await expect
    .element(page.getByRole('alert'))
    .toHaveTextContent('The human check did not pass. Try again.');
  await expect.element(button()).toHaveAttribute('aria-disabled', 'true');

  outcome.answer?.();
  await expect.element(button()).not.toHaveAttribute('aria-disabled');
  await press();
  await vi.waitFor(() =>
    expect(addPasskey).toHaveBeenLastCalledWith(
      expect.objectContaining({
        fetchOptions: {
          headers: expect.objectContaining({ [TURNSTILE_TOKEN_HEADER]: 'token-2' }),
        },
      }),
    ),
  );
});
