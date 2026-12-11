import { afterEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import { turnstile } from '../../test/turnstile.ts';
import HumanCheck from '../HumanCheck.tsx';

const render = browserRender();

// The provider remounts its subtree once it restores the saved locale, which would start a second check of its own.
const settledLocale = async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(null);
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en-US'));
};

afterEach(() => {
  vi.useRealTimers();
});

test('a failed check says so above the button it gates, and Try again runs a new one', async () => {
  await settledLocale();
  const outcome = turnstile();
  outcome.next = 'fail';
  const onToken = vi.fn<(token: string | null) => void>();

  render(<HumanCheck action="signup" id="human" onToken={onToken} siteKey="site-key" />);

  await expect
    .element(page.getByRole('alert').getByText('The human check did not pass. Try again.'))
    .toBeVisible();
  expect(onToken).not.toHaveBeenCalledWith(expect.any(String));

  outcome.next = 'pass';
  await page.getByRole('button', { name: 'Try again' }).click();

  await vi.waitFor(() => expect(onToken).toHaveBeenLastCalledWith(expect.any(String)));
  await expect.element(page.getByRole('alert')).not.toBeInTheDocument();
});

// The alert and its button go away with the click: focus would drop to <body>, and a status line mounted already
// filled in is often not read out.
test('Try again moves focus to the status line, which was there before it says the check runs', async () => {
  await settledLocale();
  const outcome = turnstile();
  outcome.next = 'fail';
  render(<HumanCheck action="signup" id="human" onToken={() => {}} siteKey="site-key" />);
  await expect.element(page.getByRole('alert')).toBeVisible();
  const status = page.getByRole('status').element();

  // Never answers, so the line keeps saying the check runs.
  vi.stubGlobal('turnstile', { execute: () => {}, remove: () => {}, render: () => 'w-next' });
  await page.getByRole('button', { name: 'Try again' }).click();

  await expect.element(page.getByRole('status')).toHaveTextContent('Running the human check…');
  expect(page.getByRole('status').element()).toBe(status);
  expect(document.activeElement).toBe(status);
});

// A token lives 300 s. One kept past that fails siteverify only after the person has gone through the passkey prompt.
test('a token is renewed before it expires', async () => {
  await settledLocale();

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  turnstile();
  const onToken = vi.fn<(token: string | null) => void>();
  render(<HumanCheck action="signup" id="human" onToken={onToken} siteKey="site-key" />);
  await vi.waitFor(() => expect(onToken).toHaveBeenLastCalledWith('token-1'));

  await vi.advanceTimersByTimeAsync(239_000);
  expect(onToken).toHaveBeenLastCalledWith('token-1');
  await vi.advanceTimersByTimeAsync(1000);
  await vi.waitFor(() => expect(onToken).toHaveBeenLastCalledWith('token-2'));
  // The old token stays usable while the new one is fetched: the button never goes dark for a renewal.
  expect(onToken).not.toHaveBeenCalledWith(null);
});

test('a renewal that fails takes the old token back and offers Try again', async () => {
  await settledLocale();

  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const outcome = turnstile();
  const onToken = vi.fn<(token: string | null) => void>();
  render(<HumanCheck action="signup" id="human" onToken={onToken} siteKey="site-key" />);
  await vi.waitFor(() => expect(onToken).toHaveBeenLastCalledWith('token-1'));

  outcome.next = 'fail';
  await vi.advanceTimersByTimeAsync(240_000);

  await vi.waitFor(() => expect(onToken).toHaveBeenLastCalledWith(null));
  await expect
    .element(page.getByRole('alert').getByText('The human check did not pass. Try again.'))
    .toBeVisible();
});
