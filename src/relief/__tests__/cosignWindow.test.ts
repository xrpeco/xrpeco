import { expect, test, vi } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { RELIEF_ISSUER } from '../../demo/scenario.ts';
import { partialFake } from '../../test/fakes.ts';
import { COSIGN_TTL_MS, prepareCosign } from '../cosign.ts';

const CURRENT_LEDGER = 9_000_000;

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// autofill's own window: a few ledgers past the one open now.
vi.mock('xrp-dev/client', async (original) => ({
  ...(await original<typeof import('xrp-dev/client')>()),
  autofill: async (_client: unknown, tx: TxJson) => ({
    ...tx,
    Fee: '12',
    LastLedgerSequence: CURRENT_LEDGER + 20,
    Sequence: 4_812_001,
  }),
}));

// rippled keeps a ledger open at least ledgerMinClose (2 s) and spends at least ledgerMinConsensus (1.95 s) agreeing on
// it (include/xrpl/consensus/ConsensusParms.h), so no ledger closes sooner than 3.95 s after the last.
const FASTEST_LEDGER_MS = 3950;

test('a request outlives its wait: the ledger cannot pass its LastLedgerSequence before the request expires', async () => {
  // SAFETY: autofill is mocked above, so prepareCosign never calls the client.
  const tx = await prepareCosign(partialFake<object, RpcClient>({}), {
    Account: RELIEF_ISSUER,
    TransactionType: 'CredentialCreate',
  });

  expect(
    (Number(tx.LastLedgerSequence) - CURRENT_LEDGER) * FASTEST_LEDGER_MS,
  ).toBeGreaterThanOrEqual(COSIGN_TTL_MS);
  expect(tx.SigningPubKey).toBe('');
});
