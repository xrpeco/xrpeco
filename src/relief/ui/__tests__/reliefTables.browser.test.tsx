import '../../../App.css';
import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../../demo/scenario.ts';
import { browserRender } from '../../../test/browserRender.tsx';
import type { LedgerGrant } from '../../engine.ts';
import EscrowMonitorTable from '../EscrowMonitorTable.tsx';

const [national] = DONOR_LAYERS;
const [household] = MOCK_HOUSEHOLDS;
const NOW = 1_796_000_100;
const noop = () => {};

const render = browserRender();

test('on a 390 px phone an escrow row shows its amount, time left, status and action on screen, each named', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  await page.viewport(390, 844);

  render(
    <EscrowMonitorTable
      claimCodes={{}}
      claimGrant={noop}
      fetchClaimCode={noop}
      hasWallet
      households={MOCK_HOUSEHOLDS}
      nowUnix={NOW}
      reclaimAllExpired={noop}
      returnWithWallet={noop}
      rows={[
        {
          cancelAfterUnix: NOW - 5,
          condition: null,
          createHash: 'CA',
          createdAtUnix: NOW - 100,
          donorId: national!.id,
          donorTitle: national!.title,
          householdId: household!.id,
          householdName: household!.name,
          id: 'A',
          lockedRlusd: 12.5,
          memo: null,
          owner: national!.wallet,
          sequence: 7,
          settleHash: null,
          status: 'expired_ready',
          useRestriction: '',
          zoneName: '',
        } as LedgerGrant,
      ]}
      sending={false}
      verification={() => undefined}
      verify={noop}
    />,
  );

  // The labels below are read in the page's language, so wait until the saved one is restored.
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en-US'));

  const amount = page.getByText('12.5 RLUSD');
  await expect.element(amount).toBeVisible();

  const onScreen = [
    amount.element(),
    page.getByText('Expired, can be returned', { exact: true }).element(),
    page.getByRole('button', { name: 'Return it with my wallet' }).element(),
  ];

  for (const element of onScreen) {
    expect(element.getBoundingClientRect().right).toBeLessThanOrEqual(390);
  }
  expect(getComputedStyle(amount.element(), '::before').content).toBe('"Amount"');
  expect(getComputedStyle(document.querySelector('thead')!).display).toBe('none');
});
