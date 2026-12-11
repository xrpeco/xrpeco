import '../../../App.css';
import { expect, test, vi } from 'vite-plus/test';
import { page, userEvent } from 'vite-plus/test/browser/context';
import { DISASTER_ZONES, DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../../demo/scenario.ts';
import { browserRender } from '../../../test/browserRender.tsx';
import { summarizeDonorFlows, type LedgerGrant } from '../../engine.ts';
import DonorBudgetBar from '../DonorBudgetBar.tsx';
import { DonorConditions } from '../DonorFlowCard.tsx';
import EscrowMonitorTable from '../EscrowMonitorTable.tsx';
import { formatTerm } from '../reliefView.ts';

const [national] = DONOR_LAYERS;
const [household] = MOCK_HOUSEHOLDS;
const NOW = 1_796_000_100;

const grant = (over: Partial<LedgerGrant> & Pick<LedgerGrant, 'id' | 'status'>) =>
  ({
    cancelAfterUnix: 1_796_000_200,
    condition: null,
    createHash: `C${over.id}`,
    createdAtUnix: 1_796_000_000,
    donorId: national!.id,
    donorTitle: national!.title,
    householdId: household!.id,
    householdName: household!.name,
    lockedRlusd: 10,
    memo: null,
    owner: national!.wallet,
    sequence: 1,
    settleHash: null,
    useRestriction: '',
    zoneName: '',
    ...over,
  }) as LedgerGrant;

const render = browserRender();

const tooltipOpacity = (el: Element) =>
  getComputedStyle(el.querySelector('.tooltip-content')!).opacity;

test('a donor bar names every segment with its exact value, on hover and on keyboard focus', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');

  const [flow] = summarizeDonorFlows(
    [
      grant({ id: 'A', lockedRlusd: 10, status: 'claimed', settleHash: 'F' }),
      grant({ id: 'B', lockedRlusd: 20, status: 'escrowed' }),
    ],
    [national!],
  );

  render(<DonorBudgetBar flow={flow!} />);

  const paid = page.getByRole('img', { name: /^Paid out \(EscrowFinish\): [\d,.]+ RLUSD \(/ });
  await expect.element(paid).toBeVisible();
  await expect.element(page.getByRole('img', { name: /^Held until deadline/ })).toBeVisible();

  const tip = paid.element().closest('li')!;

  expect(tooltipOpacity(tip)).toBe('0');
  await userEvent.tab();
  await expect.poll(() => tooltipOpacity(tip)).toBe('1');
  await userEvent.tab();
  await expect.poll(() => tooltipOpacity(tip)).toBe('0');
  await userEvent.hover(tip);
  await expect.poll(() => tooltipOpacity(tip)).toBe('1');
});

test('a donor with nothing allocated and no budget draws no segments', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');

  render(
    <DonorBudgetBar
      flow={{
        budgetRlusd: 0,
        claimedRlusd: 0,
        donorId: national!.id,
        donorTitle: 'Empty donor',
        escrowedRlusd: 0,
        reclaimedRlusd: 0,
        remainingRlusd: 0,
        roleLabel: '',
      }}
    />,
  );

  await expect.element(page.getByRole('list', { name: 'Budget split: Empty donor' })).toBeVisible();
  expect(document.querySelectorAll('[role="img"]')).toHaveLength(0);
});

const noop = () => {};

test('an open escrow shows its remaining window, an expired one a warning bar, and one without a creation time only an indicator', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');

  render(
    <EscrowMonitorTable
      claimCodes={{ CA: 'code' }}
      claimGrant={noop}
      fetchClaimCode={noop}
      hasWallet
      households={MOCK_HOUSEHOLDS}
      nowUnix={NOW}
      reclaimAllExpired={noop}
      returnWithWallet={noop}
      rows={[
        grant({ id: 'A', status: 'escrowed' }),
        grant({ id: 'B', status: 'expired_ready', cancelAfterUnix: NOW - 5 }),
        grant({ id: 'C', status: 'escrowed', createdAtUnix: 946_684_800 }),
      ]}
      sending={false}
      verification={() => undefined}
      verify={noop}
    />,
  );

  const open = page.getByRole('progressbar', { name: '50% of the escrow window left' });
  await expect.element(open).toHaveAttribute('value', '50');
  await expect.element(open).toHaveClass('progress-primary');

  const expired = page.getByRole('progressbar', { name: 'Expired, can be returned' });
  await expect.element(expired).toHaveAttribute('value', '100');
  await expect.element(expired).toHaveClass('progress-warning');

  await expect
    .element(page.getByRole('img', { name: 'Held until deadline (Escrow)' }))
    .toBeVisible();
  expect(document.querySelectorAll('progress')).toHaveLength(2);
});

const edogawa = () => DISASTER_ZONES.find((zone) => zone.id === 'edogawa-hirai')!.name;

test('each donor shows its own area, classes, window and use; the pool leaves out the ward only the Support Act covers', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(<DonorConditions donors={DONOR_LAYERS} zones={DISASTER_ZONES} />);
  // The expected names below are read in the page's language, so wait until the saved one is restored.
  await vi.waitFor(() => expect(document.documentElement.lang).toBe('en-US'));

  const cards = page.getByRole('listitem');
  const [, , pool] = DONOR_LAYERS;

  await expect.element(cards.nth(0)).toMatchTextContent(edogawa());
  await expect.element(cards.nth(0)).toMatchTextContent(formatTerm(180));
  await expect.element(cards.nth(2)).toMatchTextContent(formatTerm(pool!.demoTermSeconds));
  await expect.element(cards.nth(2)).toMatchTextContent(pool!.useRestriction);
  await expect.element(cards.nth(2)).not.toMatchTextContent(edogawa());
  expect(cards.all()).toHaveLength(3);
});

test('the Receipt link shows only for a grant that has a receipt NFT', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  const realFetch = globalThis.fetch;

  vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) =>
    new Request(input).url.includes('/api/relief-receipts')
      ? Promise.resolve(Response.json({ receipts: [{ escrow: 'CA' }] }))
      : realFetch(input, init),
  );

  try {
    render(
      <EscrowMonitorTable
        claimCodes={{}}
        claimGrant={noop}
        fetchClaimCode={noop}
        hasWallet={false}
        households={MOCK_HOUSEHOLDS}
        nowUnix={NOW}
        reclaimAllExpired={noop}
        returnWithWallet={noop}
        rows={[grant({ id: 'A', status: 'escrowed' }), grant({ id: 'B', status: 'escrowed' })]}
        sending={false}
        verification={() => undefined}
        verify={noop}
      />,
    );

    await expect
      .element(page.getByRole('link', { name: 'Receipt' }))
      .toHaveAttribute('href', '/api/relief-receipts?escrow=CA');
    expect(document.querySelectorAll('a[href^="/api/relief-receipts"]')).toHaveLength(1);
  } finally {
    vi.unstubAllGlobals();
  }
});
