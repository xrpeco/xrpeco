import '../../App.css';
import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import Senbazuru from '../Senbazuru.tsx';

vi.mock('@void/react', () => ({
  Link: ({
    children,
    className,
    href,
  }: {
    children: React.ReactNode;
    className?: string;
    href: string;
  }) => (
    <a className={className} href={href}>
      {children}
    </a>
  ),
  useRouter: () => ({ visit: async () => {} }),
}));

const gift = (n: number) => ({
  closedAt: n,
  counterparty: `r${n}`,
  direction: 'in' as const,
  drops: 1_000_000n * BigInt(n),
  hash: `H${n}`.padEnd(64, '0'),
  message: n === 2 ? 'Hang in there' : null,
});

const render = browserRender();

test('on a 390 px phone every folded crane is also a receipt link at least 24 px tall, newest first', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  await page.viewport(390, 844);
  const gifts = [gift(1), gift(2), gift(3)];

  render(<Senbazuru count={gifts.length} donations={gifts} />);

  const list = page.getByRole('list', { name: 'Folded cranes and their receipts' });
  await expect.element(list).toBeVisible();

  const rows = list.getByRole('link').elements();
  expect(rows.map((row) => row.textContent)).toEqual([
    'Crane 3: 3 XRP',
    'Crane 2: 2 XRP · Hang in there',
    'Crane 1: 1 XRP',
  ]);
  expect(rows[0]).toHaveAttribute('href', `/tx/${gifts[2]!.hash}`);

  for (const row of rows) {
    expect(row.getBoundingClientRect().height).toBeGreaterThanOrEqual(24);
  }
});
