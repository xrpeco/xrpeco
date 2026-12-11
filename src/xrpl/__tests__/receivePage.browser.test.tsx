import type { ReactNode } from 'react';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { page } from 'vite-plus/test/browser/context';
import { ClientError, NETWORK_PRESETS } from 'xrp-dev/client';
import ReceivePage from '../../../pages/receive.tsx';
import { notifyStored } from '../../lib/storage.ts';
import { browserRender } from '../../test/browserRender.tsx';
import { fakeLedger } from '../../test/fakes.ts';

const ME = 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh';
const PAYER = 'rPT1Sjq2YGrBMTttX4GZHjKu9dyfzbpAYe';
const CLAIM_HASH = 'C1'.repeat(32);

const { ledgerState, send } = vi.hoisted(() => ({
  ledgerState: { active: false },
  send: vi.fn(),
}));

const { client: mockClient } = fakeLedger({
  account_info: () => {
    if (!ledgerState.active) {
      throw new ClientError({ message: 'actNotFound', reason: 'rippled_error' });
    }

    return { account_data: { Balance: '2000000', OwnerCount: 0, Sequence: 1 } };
  },
  account_lines: () => ({ lines: [] }),
  account_objects: () => ({ account_objects: [] }),
  fee: () => ({ drops: { base_fee: '10', open_ledger_fee: '10' }, ledger_current_index: 100 }),
});

vi.mock('@void/react', () => ({
  Link: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));
vi.mock('../walletStore.ts', async (original) => ({
  ...(await original<typeof import('../walletStore.ts')>()),
  useWallet: () => ({ address: ME, credentialId: 'id', kind: 'passkey', publicKey: '02' }),
}));
vi.mock('../network.ts', async (original) => ({
  ...(await original<typeof import('../network.ts')>()),
  useClient: () => mockClient,
  useNetwork: () => NETWORK_PRESETS['xrpl:testnet'],
}));
vi.mock('../send.ts', () => ({ useSend: () => ({ send }) }));

const render = browserRender();

beforeEach(() => {
  ledgerState.active = false;
  send.mockReset();
  localStorage.setItem('fbtee:locale', 'en-US');
});

const setOutbox = (status: 'queued' | 'settled') => {
  localStorage.setItem(
    'eco:outbox',
    JSON.stringify([
      { blob: 'AB', drops: '1500000', from: PAYER, hash: 'D'.repeat(64), receivedAt: 1, status },
    ]),
  );
  notifyStored('eco:outbox');
};

// The first incoming payment activates the wallet; the page must not keep saying it is unusable.
test('the not-ready warning goes away once an incoming payment settles', async () => {
  ledgerState.active = false;
  setOutbox('queued');
  render(<ReceivePage />);

  await expect.element(page.getByText(/This wallet is not ready to use yet/)).toBeVisible();

  ledgerState.active = true;
  setOutbox('settled');

  await expect
    .element(page.getByText(/This wallet is not ready to use yet/))
    .not.toBeInTheDocument();
});

test('confirming a prepaid claim on the ledger shows that it was received, with its transaction', async () => {
  ledgerState.active = true;
  send.mockResolvedValue({ hash: CLAIM_HASH });
  localStorage.setItem(
    'eco:paychan-claims',
    JSON.stringify([
      {
        account: PAYER,
        amountDrops: '1000000',
        channelId: 'AB'.repeat(32),
        deltaDrops: '1000000',
        publicKey: `ED${'CD'.repeat(32)}`,
        receivedAt: 1,
        signature: 'EF'.repeat(64),
      },
    ]),
  );
  render(<ReceivePage />);

  await page.getByRole('button', { name: 'Confirm receipt on the ledger' }).click();

  await expect
    .element(page.getByText('Received. The claim is confirmed on the ledger.'))
    .toBeVisible();
  await expect
    .element(page.getByRole('link', { name: CLAIM_HASH }))
    .toHaveAttribute('href', `/tx/${CLAIM_HASH}`);
  await expect
    .element(page.getByRole('button', { name: 'Confirm receipt on the ledger' }))
    .not.toBeInTheDocument();
});
