import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import useLedger from '../../xrpl/useLedger.ts';
import LedgerState from '../LedgerState.tsx';

const { online } = vi.hoisted(() => ({ online: { value: true } }));

vi.mock('../../lib/useOnline.ts', () => ({ default: () => online.value }));

const render = browserRender();

const Balance = ({ read }: { read: () => Promise<string> }) => (
  <LedgerState read={useLedger(read, 'k')}>{(data) => <p>{data}</p>}</LedgerState>
);

test('going offline keeps the last read, shows no error card, and reads again when the signal returns', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  online.value = true;
  let balance = '10 XRP';
  const read = vi.fn(() =>
    online.value ? Promise.resolve(balance) : Promise.reject(new Error('fetch failed')),
  );

  render(<Balance read={read} />);
  await expect.element(page.getByText('10 XRP')).toBeVisible();

  online.value = false;
  const calls = read.mock.calls.length;
  render(<Balance read={read} />);
  await vi.waitFor(() => expect(read.mock.calls.length).toBeGreaterThan(calls));
  await expect.element(page.getByText('10 XRP')).toBeVisible();

  balance = '12 XRP';
  online.value = true;
  render(<Balance read={read} />);
  await expect.element(page.getByText('12 XRP')).toBeVisible();
});

test('a read that fails offline shows one calm line instead of the error card, and clears on reconnect', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  online.value = false;
  const read = vi.fn(() =>
    online.value ? Promise.resolve('3 XRP') : Promise.reject(new Error('fetch failed')),
  );

  render(<Balance read={read} />);
  await expect.element(page.getByText(/No signal, so the ledger cannot be read/)).toBeVisible();
  expect(page.getByRole('alert').elements()).toHaveLength(0);

  online.value = true;
  render(<Balance read={read} />);
  await expect.element(page.getByText('3 XRP')).toBeVisible();
});
