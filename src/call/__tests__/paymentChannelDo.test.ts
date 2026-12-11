import { describe, expect, it } from 'vite-plus/test';
import {
  advanceChannelState,
  dropsString,
  durableChannelMppStore,
  finalizeChannelState,
  handleChannelAlarm,
  INITIAL_PAYMENT_CHANNEL_STATE,
  MAX_XRP_DROPS,
  parseDrops,
  type PaymentChannelDoState,
  type PaymentChannelDoStub,
} from '../paymentChannelState.ts';
import { memoryMppStore } from '../paymentStore.ts';

const createInMemoryDoHost = (nowRef: { value: number }) => {
  const instances = new Map<string, { alarmAt: number | null; state: PaymentChannelDoState }>();

  const ensure = (name: string) => {
    let inst = instances.get(name);

    if (!inst) {
      inst = { alarmAt: null, state: { ...INITIAL_PAYMENT_CHANNEL_STATE } };
      instances.set(name, inst);
    }

    return inst;
  };

  const getStub = (name: string): PaymentChannelDoStub => ({
    advance: async (input) => {
      const inst = ensure(name);
      const { result, state } = advanceChannelState(inst.state, {
        cumulativeDrops: parseDrops(input.cumulativeDrops),
        idleMs: input.idleMs,
        minIncrementDrops: parseDrops(input.minIncrementDrops),
        now: input.now ?? nowRef.value,
        signature: input.signature,
      });

      if (result.ok) {
        inst.state = state;
        inst.alarmAt = result.nextAlarmAt;
      }

      return result;
    },
    finalize: async (at) => {
      const inst = ensure(name);
      const { changed, state } = finalizeChannelState(inst.state, at ?? nowRef.value);

      if (changed) {
        inst.state = state;
        inst.alarmAt = null;
      }

      return changed;
    },
    read: async () => ({ ...ensure(name).state }),
  });

  const fireAlarm = (name: string) => {
    const inst = ensure(name);
    const { outcome, state } = handleChannelAlarm(inst.state, nowRef.value);
    inst.state = state;
    inst.alarmAt = null;

    return outcome;
  };

  return { fireAlarm, getStub, instances };
};

describe('PaymentChannelSession Durable Object SQLite state & Alarm lifecycle', () => {
  it('advances cumulative marks, schedules idle auto-close alarms, and finalizes on alarm wakeup', async () => {
    const clock = { value: 1_700_000_000_000 };
    const host = createInMemoryDoHost(clock);
    const store = durableChannelMppStore({
      getStub: host.getStub,
      idleMs: 30_000,
      replayStore: memoryMppStore(),
    });
    const channelId = 'cd'.repeat(32);
    const key = `testnet:${channelId.toUpperCase()}`;

    expect(await store.readChannelMark('testnet', channelId)).toBeNull();

    // 1st voucher schedules an idle Alarm 30s in the future.
    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 50_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: true, previousDrops: 0n });
    expect(host.instances.get(key)?.alarmAt).toBe(clock.value + 30_000);

    // 2nd voucher extends the idle Alarm window.
    clock.value += 10_000;
    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 120_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: true, previousDrops: 50_000n });
    expect(host.instances.get(key)?.alarmAt).toBe(clock.value + 30_000);

    // Early alarm before deadline does nothing.
    clock.value += 10_000;
    expect(host.fireAlarm(key)).toEqual({ finalized: false });

    // Once idle deadline passes, alarm wakes the hibernated DO and finalizes for collector settlement.
    clock.value += 25_000;
    expect(host.fireAlarm(key)).toEqual({
      cumulativeDrops: '120000',
      finalized: true,
      lastSignature: null,
    });
    expect(await store.readChannelMark('testnet', channelId)).toEqual({
      cumulativeDrops: 120_000n,
      finalized: true,
    });
    expect(host.instances.get(key)?.state.autoClosePending).toBe(true);

    // Post-alarm vouchers are immediately rejected as finalized.
    expect(
      await store.advanceChannelMark({
        channelId,
        cumulativeDrops: 200_000n,
        minIncrementDrops: 50_000n,
        network: 'testnet',
      }),
    ).toEqual({ ok: false, previousDrops: 120_000n, reason: 'finalized' });
  });

  it('rejects a non-numeric or negative drop count at the Durable Object boundary', async () => {
    const clock = { value: 1_700_000_000_000 };
    const host = createInMemoryDoHost(clock);
    const channelId = 'ee'.repeat(32);

    await expect(
      host.getStub(`testnet:${channelId.toUpperCase()}`).advance({
        cumulativeDrops: '-1',
        minIncrementDrops: '50000',
      }),
    ).rejects.toThrow();
    await expect(
      host.getStub(`testnet:${channelId.toUpperCase()}`).advance({
        cumulativeDrops: '1e6',
        minIncrementDrops: '50000',
      }),
    ).rejects.toThrow();
  });

  it('round-trips the XRPL supply cap and rejects values above MAX_XRP_DROPS', () => {
    expect(parseDrops(dropsString(MAX_XRP_DROPS))).toBe(String(MAX_XRP_DROPS));
    expect(() => dropsString(MAX_XRP_DROPS + 1n)).toThrow(RangeError);
    expect(() => parseDrops(String(MAX_XRP_DROPS + 1n))).toThrow();
  });

  it('clears the scheduled alarm when explicitly finalized by a collector', async () => {
    const clock = { value: 1_700_000_000_000 };
    const host = createInMemoryDoHost(clock);
    const store = durableChannelMppStore({
      getStub: host.getStub,
      idleMs: 60_000,
      replayStore: memoryMppStore(),
    });
    const channelId = 'ef'.repeat(32);
    const key = `testnet:${channelId.toUpperCase()}`;

    await store.advanceChannelMark({
      channelId,
      cumulativeDrops: 50_000n,
      minIncrementDrops: 50_000n,
      network: 'testnet',
    });
    expect(host.instances.get(key)?.alarmAt).not.toBeNull();

    expect(await store.finalizeChannel('testnet', channelId)).toBe(true);
    expect(await store.finalizeChannel('testnet', channelId)).toBe(false);
    expect(host.instances.get(key)?.alarmAt).toBeNull();
  });
});
