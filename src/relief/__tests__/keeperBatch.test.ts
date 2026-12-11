import { expect, test, vi } from 'vite-plus/test';
import { decode } from 'xrp-dev/codec';
import { buildBatch } from '../../xrpl/batch.ts';
import { keypairFromEntropy } from '../../xrpl/keys.ts';
import { keeperBatchSign } from '../ledger.ts';

const keeper = keypairFromEntropy(new Uint8Array(16).fill(7), 'ed25519');

// The real seed derives the pinned keeper; a test key stands in for it.
vi.mock('../../demo/keys.ts', async (original) => ({
  ...(await original<typeof import('../../demo/keys.ts')>()),
  reliefKeypair: () => ({ ...keeper, privateKey: keeper.privateKey.slice() }),
}));

const cancel = (sequence: number) => ({
  Account: keeper.address,
  OfferSequence: sequence,
  Owner: keeper.address,
  TransactionType: 'EscrowCancel',
});

// xrp-dev's Wallet refuses every Batch; on testnet the keeper's first Batch of two returns threw before it was sent.
test('the keeper signs an INDEPENDENT Batch of expired-grant returns', async () => {
  const { tx } = buildBatch({
    account: keeper.address,
    baseFee: 10n,
    inner: [cancel(1), cancel(2)],
    lastLedgerSequence: 120,
    mode: 'INDEPENDENT',
    sequence: 100,
  });

  const [blob] = await keeperBatchSign('test-master')([tx]);

  expect(decode(blob!)).toMatchObject({ Account: keeper.address, TransactionType: 'Batch' });
});
