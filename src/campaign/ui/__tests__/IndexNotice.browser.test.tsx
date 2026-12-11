import { expect, test } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../../test/browserRender.tsx';
import { IndexNotice } from '../CampaignOverviewCards.tsx';

const render = browserRender();

const renderChecked = (checked: number) =>
  render(
    <IndexNotice
      check={{ ahead: [], checked, missing: [], unknown: [] }}
      error={null}
      indexedLedger={123}
      onRetry={() => {}}
    />,
  );

test('a matching index with checked transactions gets the success badge', async () => {
  renderChecked(3);

  await expect.element(page.getByText('Matches the ledger')).toBeVisible();
});

test('nothing checked shows a neutral line, not the success badge', async () => {
  renderChecked(0);

  await expect.element(page.getByText(/No indexed transactions to compare yet/)).toBeVisible();
  await expect.element(page.getByText(/indexed up to ledger 123/i)).toBeVisible();
  expect(page.getByText('Matches the ledger').elements()).toHaveLength(0);
});
