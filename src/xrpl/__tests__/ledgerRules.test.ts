import { expect, test } from 'vite-plus/test';
import type { RpcClient } from 'xrp-dev/client';
import { freshStorage } from '../../test/fakes.ts';
import {
  OFFLINE_FEE_WARN_DROPS,
  offlineFeeNear,
  readBaseFee,
  readLedgerRules,
  refreshBaseFee,
  rulesWarnings,
} from '../ledgerRules.ts';

const FEE_SETTINGS = '4BC50C9B0D8515D3EAAE1E74B29A95804346C491EE1A95BF25E4AAB854A6A651';

// The shared fakeLedger has no `feature` method or `index` param; this reads only what readLedgerRules asks.
const ledgerWith = (fees: Record<string, number | string>): RpcClient => ({
  async request<T>(method: string, params: { index?: string } = {}): Promise<T> {
    if (method === 'feature') {
      // SAFETY: readLedgerRules parses this reply with its own schema.
      return { features: {} } as T;
    }

    if (method === 'ledger_entry' && params.index === FEE_SETTINGS) {
      // SAFETY: as above.
      return { node: fees } as T;
    }

    throw new Error('entryNotFound');
  },
});

// Testnet still answers with the pre-XRPFees fields, where BaseFee is a UInt64 in hex; mainnet uses BaseFeeDrops.
test.each([
  ['testnet', { BaseFee: 'a', ReserveBase: 1_000_000, ReserveIncrement: 200_000 }],
  ['mainnet', { BaseFeeDrops: '10', ReserveBaseDrops: '1000000', ReserveIncrementDrops: '200000' }],
])('reads the base fee from FeeSettings on %s', async (_, fees) => {
  expect(await readLedgerRules(ledgerWith(fees))).toMatchObject({ baseFee: 10n });
});

const warnings = async (baseFee: bigint) =>
  rulesWarnings(
    await readLedgerRules(
      ledgerWith({
        BaseFeeDrops: String(baseFee),
        ReserveBaseDrops: '1000000',
        ReserveIncrementDrops: '200000',
      }),
    ),
  );

// OFFLINE_FEE is fixed inside signed offline QRs; a base fee near it means those payments stop going through.
test('warns once the base fee reaches half the offline fee', async () => {
  expect(OFFLINE_FEE_WARN_DROPS).toBe(50n);
  expect(await warnings(49n)).not.toContain('offline_fee_near');
  expect(await warnings(50n)).toContain('offline_fee_near');
});

test('the client-side base fee read flags a fee near the offline fee', async () => {
  expect(await readBaseFee(ledgerWith({ BaseFee: '32' }))).toBe(50n);
  expect(offlineFeeNear(50n)).toBe(true);
  expect(offlineFeeNear(10n)).toBe(false);
});

// Part of the online refresh on /pay and /receive: a failed read must not fail the rest of it.
test('refreshing the base fee keeps the cached value when the read fails', async () => {
  freshStorage();
  await refreshBaseFee(ledgerWith({ BaseFeeDrops: '60' }));
  expect(localStorage.getItem('eco:base-fee')).toBe('"60"');

  const failing: RpcClient = {
    request: () => Promise.reject(new Error('HTTP 429')),
  };

  await expect(refreshBaseFee(failing)).resolves.toBeUndefined();
  expect(localStorage.getItem('eco:base-fee')).toBe('"60"');
});

// xrpl.org transaction cost: congestion shows as open-ledger fee escalation, while the base fee stays at 10 drops.
test('an escalated open-ledger fee counts as congestion for the offline fee choice', async () => {
  freshStorage();
  const congested: RpcClient = {
    async request<T>(method: string, params: { index?: string } = {}): Promise<T> {
      if (method === 'fee') {
        // SAFETY: refreshBaseFee parses this reply with its own schema.
        return { drops: { open_ledger_fee: '5000' } } as T;
      }

      return ledgerWith({ BaseFeeDrops: '10' }).request(method, params);
    },
  };

  await refreshBaseFee(congested);

  expect(localStorage.getItem('eco:base-fee')).toBe('"5000"');
});
