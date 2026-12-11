import { expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { browserRender } from '../../test/browserRender.tsx';
import { StampNftActions } from '../HankoStamp.tsx';

const send = vi.fn(async () => ({ hash: 'DA498649CB'.padEnd(64, '0') }));

vi.mock('void/client', () => ({ fetch: async () => ({ uri: 'ipfs://stamp' }) }));
vi.mock('../../xrpl/send.ts', () => ({ useSend: () => ({ client: {}, send }) }));
vi.mock('../../xrpl/hankoNft.ts', async (original) => ({
  ...(await original<typeof import('../../xrpl/hankoNft.ts')>()),
  // The ledger read that would show the minted NFT has not caught up yet.
  awaitStampUri: async () => undefined,
}));

const render = browserRender();

test('a minted stamp cannot be minted again while the ledger read lags', async () => {
  localStorage.setItem('fbtee:locale', 'en-US');
  render(
    <StampNftActions
      control={{
        action: 'mint',
        address: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
        boxId: 'b1',
        metadataUrl: null,
        nft: null,
        onUpdated: () => {},
      }}
    />,
  );

  await page.getByRole('button', { name: 'Get this stamp' }).click();

  await expect.element(page.getByRole('status')).toBeVisible();
  await expect
    .element(page.getByRole('button', { name: 'Get this stamp' }))
    .not.toBeInTheDocument();
  expect(send).toHaveBeenCalledOnce();
});
