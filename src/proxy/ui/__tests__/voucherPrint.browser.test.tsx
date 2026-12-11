import { expect, test, vi } from 'vite-plus/test';
import { cdp, page } from 'vite-plus/test/browser/context';
import '../../../App.css';
import { browserRender } from '../../../test/browserRender.tsx';
import { VoucherPaper } from '../ProxyVoucherCards.tsx';

const voucher = {
  code: 'xrp.eco/voucher/v1/13108/6f1e',
  createdAt: Date.now(),
  drops: '3000000',
  expiresAt: Date.now() + 7 * 24 * 60 * 60 * 1000,
  shop: 'rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH',
};

const render = browserRender();

// This file runs inside the test iframe, so the document here is the one under test.
const visibility = (text: string) => {
  const element = [...document.querySelectorAll('p, span, div')].find(
    (node) => node.textContent?.trim() === text,
  );

  return element ? getComputedStyle(element).visibility : 'missing';
};

test('Printing a paper voucher adds print-target on beforeprint and prints only that card under print media', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  const printed = vi.spyOn(window, 'print').mockImplementation(() => undefined);

  render(
    <main id="main">
      <p>Other page content</p>
      <VoucherPaper voucher={voucher} />
    </main>,
  );

  await expect.element(page.getByText('Other page content')).toBeVisible();
  await page.getByRole('button', { name: 'Print' }).click();

  expect(printed).toHaveBeenCalledOnce();

  // The browser fires beforeprint around the dialog, after print() has returned in some browsers.
  window.dispatchEvent(new Event('beforeprint'));
  const session = cdp();

  try {
    await session.send('Emulation.setEmulatedMedia', { media: 'print' });

    expect(visibility('Other page content')).toBe('hidden');
    expect(visibility('3 XRP')).toBe('visible');
  } finally {
    window.dispatchEvent(new Event('afterprint'));
    await session.send('Emulation.setEmulatedMedia', { media: '' });
    printed.mockRestore();
  }

  expect(document.querySelector('.print-target')).toBeNull();

  // A later plain Ctrl+P (nothing armed) must not resurrect the voucher.
  window.dispatchEvent(new Event('beforeprint'));
  expect(document.querySelector('.print-target')).toBeNull();
  expect(visibility('Other page content')).toBe('visible');
});
