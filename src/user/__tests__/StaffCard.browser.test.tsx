import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import StaffCard from '../StaffCard.tsx';

const render = browserRender();

test('active staff see how many requests wait for them, linked to the relief page', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(<StaffCard active role="staff" waitingForOthers={2} />);

  const link = page.getByRole('link', { name: '2 requests wait for your approval' });

  await expect.element(link).toHaveAttribute('href', '/relief');
  expect(page.getByText(/administrator role reaches more/).query()).toBeNull();
  expect(
    page
      .getByRole('link')
      .all()
      .map((link) => link.element().getAttribute('href')),
  ).toEqual(['/relief']);
});

test('an admin whose email is unconfirmed is told the role does not count yet, and gets no relief link', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(<StaffCard active={false} role="admin" waitingForOthers={0} />);

  await expect
    .element(page.getByText('Your role counts only once your email address is confirmed.'))
    .toBeVisible();
  await expect.element(page.getByText(/administrator role reaches more/)).toBeVisible();
  expect(page.getByRole('link').query()).toBeNull();
});

test('a confirmed admin also gets the link to the staff role page', async () => {
  render(<StaffCard active role="admin" waitingForOthers={0} />);

  await expect.element(page.getByRole('link').first()).toBeVisible();
  expect(
    page
      .getByRole('link')
      .all()
      .map((link) => link.element().getAttribute('href')),
  ).toEqual(['/relief', '/admin']);
});
