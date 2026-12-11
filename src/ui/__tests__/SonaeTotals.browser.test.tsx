import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { browserRender } from '../../test/browserRender.tsx';
import { fakeLedger } from '../../test/fakes.ts';
import { SonaeTotals } from '../CampaignCard.tsx';

const box = 'rN7n7otQDd6FczFgLdSqtcsAUxDkw6fzRH';
const condition = 'A0258020'.padEnd(78, '1');

const escrow = (drops: string, cond: string) => ({
  Account: 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe',
  Amount: drops,
  CancelAfter: 850_000_000,
  Condition: cond,
  Destination: box,
  LedgerEntryType: 'Escrow',
  PreviousTxnID: 'B'.repeat(64),
  Sequence: 7,
});

// The box's own pledge (15 XRP under its condition) and an escrow to it under another condition.
const ledger = fakeLedger({
  account_objects: () => ({
    account_objects: [escrow('15000000', condition), escrow('9000000', 'A0258020'.padEnd(78, '2'))],
  }),
}).client;

vi.mock('../../xrpl/network.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/network.ts')>()),
  useClient: () => ledger,
  useNetwork: () => NETWORK_PRESETS['xrpl:testnet'],
}));

const render = browserRender();

test('a pledge box card counts the XRP held in escrow under its condition, not a 0 gift tally', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');

  render(<SonaeTotals account={box} condition={condition} goalDrops={5_000_000_000} />);

  await expect.element(page.getByText(/15 XRP held in escrow from 1 pledge/)).toBeVisible();
});
