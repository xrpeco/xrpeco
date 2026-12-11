import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { browserRender } from '../../test/browserRender.tsx';
import { flow } from '../../test/fakes.ts';
import { FlowTable } from '../Ledger.tsx';

const { network } = vi.hoisted(() => ({ network: { id: 'xrpl:mainnet' as string } }));

vi.mock('../../xrpl/network.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/network.ts')>()),
  useNetwork: () =>
    NETWORK_PRESETS[network.id === 'xrpl:testnet' ? 'xrpl:testnet' : 'xrpl:mainnet'],
}));

// 2026-12-08 in Japan; bitbank's candle closing at 00:00 JST that day starts 2026-12-07T14:00Z.
const DAY = Date.parse('2026-12-08T03:00:00Z');
const CANDLE_START = Date.parse('2026-12-07T14:00:00Z');

const flows = [flow('in', 'rDonor', 1_000_000n, { closedAt: DAY, hash: 'H1' })];

const candle = () =>
  new Response(
    JSON.stringify({
      data: { candlestick: [{ ohlcv: [['100', '130', '90', '125.66', '1000', CANDLE_START]] }] },
    }),
    { headers: { 'content-type': 'application/json' } },
  );

const render = browserRender();
const saved: Array<string> = [];

beforeEach(() => {
  localStorage.setItem('fbtee:locale', 'en-US');
  network.id = 'xrpl:mainnet';
  saved.length = 0;
  // The download itself: record the file name instead of saving it.
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    saved.push(this.download);
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const freee = () =>
  page.getByRole('button', { name: 'Bank statement CSV (yen) for freee or MoneyForward Cloud' });

test('a day whose rate cannot be read saves no file and says so', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('busy', { status: 503 })),
  );
  render(<FlowTable flows={flows} />);

  await freee().click();

  await expect.element(page.getByRole('alert')).toBeVisible();
  expect(saved).toEqual([]);
});

test('with every rate in, the file is saved under the mainnet name', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => candle()),
  );
  render(<FlowTable flows={flows} />);

  await freee().click();

  await expect.poll(() => saved).toEqual(['xrp-eco-freee-jpy.csv']);
  expect(page.getByRole('alert').query()).toBeNull();
});

test('on testnet the file is named as testnet and the notice says the yen is for reference', async () => {
  network.id = 'xrpl:testnet';
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => candle()),
  );
  render(<FlowTable flows={flows} />);

  await expect.element(page.getByText(/This is testnet/)).toBeVisible();
  await freee().click();

  await expect.poll(() => saved).toEqual(['xrp-eco-freee-jpy-testnet.csv']);
});

test('the button is disabled while the rates load', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  );
  render(<FlowTable flows={flows} />);

  await freee().click();

  await expect.element(freee()).toBeDisabled();
});
