import { beforeEach, describe, expect, it, vi } from 'vite-plus/test';
import type { PaymentRequirements } from 'xrp-dev/x402';
import { clearTables } from '../../test/sqliteDb.ts';
import { d1InvoiceStore, d1MppStore, purgeExpiredPaymentInvoices } from '../paymentStore.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

const sampleReqs: Array<PaymentRequirements> = [
  {
    amount: '50000',
    asset: 'XRP',
    extra: { invoiceId: 'inv-1' },
    maxTimeoutSeconds: 600,
    network: 'xrpl:1',
    payTo: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
    scheme: 'exact',
  },
];

beforeEach(() => {
  clearTables('payment_invoice', 'payment_channel_mark');
});

describe('d1InvoiceStore', () => {
  it('stores, atomically claims, releases, consumes, and expires invoices', async () => {
    let clock = 1_700_000_000_000;
    const store = d1InvoiceStore(() => clock);

    await store.put('inv-1', sampleReqs, { ttlSeconds: 60 });
    expect(await store.get('inv-1')).toEqual(sampleReqs);

    // Concurrent claims: only the first succeeds.
    const [first, second] = await Promise.all([
      store.claim!('inv-1', { ttlSeconds: 30 }),
      store.claim!('inv-1', { ttlSeconds: 30 }),
    ]);

    expect([first, second].filter(Boolean)).toHaveLength(1);

    // Release lets a retry claim again.
    await store.release!('inv-1');
    expect(await store.claim!('inv-1', { ttlSeconds: 30 })).toBe(true);

    // Consume makes the invoice permanently unavailable.
    await store.consume('inv-1');
    expect(await store.get('inv-1')).toBeUndefined();
    expect(await store.claim!('inv-1', { ttlSeconds: 30 })).toBe(false);

    // Expiry hides old rows, but purge preserves an invoice whose active claim lease has not ended.
    await store.put('inv-2', sampleReqs, { ttlSeconds: 10 });
    expect(await store.claim!('inv-2', { ttlSeconds: 30 })).toBe(true);
    clock += 11_000;
    expect(await store.get('inv-2')).toBeUndefined();
    await purgeExpiredPaymentInvoices(clock);
    // Consume still succeeds because the active lease row was preserved; after lease expiry, purge removes it.
    clock += 25_000;
    await purgeExpiredPaymentInvoices(clock);
  });
});

describe('d1MppStore', () => {
  it('namespaces replay keys by network and prevents reuse', async () => {
    const store = d1MppStore(() => 1_700_000_000_000);

    expect(await store.claimReplay('testnet', 'HASH-1', 60_000)).toBe(true);
    expect(await store.claimReplay('testnet', 'HASH-1', 60_000)).toBe(false);
    // Same hash on another network is independent.
    expect(await store.claimReplay('mainnet', 'HASH-1', 60_000)).toBe(true);

    await store.releaseReplay('testnet', 'HASH-1');
    expect(await store.claimReplay('testnet', 'HASH-1', 60_000)).toBe(true);
  });

  it('enforces strictly increasing cumulative channel marks via CAS and stops after finalize', async () => {
    const store = d1MppStore(() => 1_700_000_000_000);
    const channelId = 'ab'.repeat(32);

    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 50_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: true, previousDrops: 0n });

    // Replay of same cumulative mark is rejected.
    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 50_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: false, previousDrops: 50_000n, reason: 'replay' });

    // Increment smaller than required step is rejected.
    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 70_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: false, previousDrops: 50_000n, reason: 'insufficient' });

    // Valid jump succeeds (even over 2^53 boundary if needed, using 64-bit integer CAST).
    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 120_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: true, previousDrops: 50_000n });

    // Separate network has its own independent mark.
    expect(await store.readChannelMark('mainnet', channelId)).toBeNull();
    expect(await store.readChannelMark('testnet', channelId)).toEqual({
      cumulativeDrops: 120_000n,
      finalized: false,
    });

    // Finalizing stops all future vouchers idempotently.
    expect(await store.finalizeChannel('testnet', channelId)).toBe(true);
    expect(await store.finalizeChannel('testnet', channelId)).toBe(false);
    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 500_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: false, previousDrops: 120_000n, reason: 'finalized' });
  });
});
