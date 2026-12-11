import * as v from 'valibot';
import type { ChannelMarkOutcome, MppStore } from './paymentStore.ts';

export const DEFAULT_CHANNEL_IDLE_CLOSE_MS = 5 * 60 * 1000;

/**
 * A non-negative integer drop count as a decimal string. The brand cannot be produced by string concatenation or
 * `String(bigint)` alone, so only `dropsString` (from a bigint) or `parseDrops` (from untrusted input) can create one.
 */
export type DropsString = string & { readonly __brand: 'DropsString' };

// XRPL total supply is 100 billion XRP (10^17 drops, 18 digits), well inside SQLite's signed 64-bit INTEGER.
export const MAX_XRP_DROPS = 100_000_000_000_000_000n;
const dropDigits = /^(?:0|[1-9]\d{0,17})$/;

/** A validated drop count from a bigint. Throws for a negative or out-of-range value. */
export const dropsString = (drops: bigint): DropsString => {
  if (drops < 0n || drops > MAX_XRP_DROPS) {
    throw new RangeError(`Drops out of range: ${drops}`);
  }

  // SAFETY: range-checked non-negative integer within XRPL's 10^17 drop supply.
  return String(drops) as DropsString;
};

const dropsInput = v.pipe(
  v.string(),
  v.regex(dropDigits),
  v.check((raw) => BigInt(raw) <= MAX_XRP_DROPS, 'Drops out of range'),
);

/** A validated drop count from untrusted input (an RPC argument or restored state). */
// SAFETY: `dropsInput` verifies non-negative decimal digits within `MAX_XRP_DROPS`.
export const parseDrops = (raw: unknown): DropsString => v.parse(dropsInput, raw) as DropsString;

export type PaymentChannelDoState = {
  autoCloseAt: number | null;
  autoClosePending: boolean;
  cumulativeDrops: DropsString;
  finalizedAt: number | null;
  lastSignature: string | null;
  updatedAt: number;
};

export const INITIAL_PAYMENT_CHANNEL_STATE: PaymentChannelDoState = {
  autoCloseAt: null,
  autoClosePending: false,
  cumulativeDrops: dropsString(0n),
  finalizedAt: null,
  lastSignature: null,
  updatedAt: 0,
};

export type AdvanceDoResult =
  | { nextAlarmAt: number; ok: true; previousDrops: DropsString }
  | { ok: false; previousDrops: DropsString; reason: 'finalized' | 'insufficient' | 'replay' };

export type ChannelTransition = { result: AdvanceDoResult; state: PaymentChannelDoState };
export type FinalizeTransition = { changed: boolean; state: PaymentChannelDoState };

/**
 * One `(network, channelId)` transition, as pure functions: each call returns the next state instead of mutating the
 * argument, so a caller cannot observe a half-applied change and the Durable Object assigns the result exactly once.
 */
export const advanceChannelState = (
  state: PaymentChannelDoState,
  input: {
    cumulativeDrops: DropsString;
    idleMs?: number;
    minIncrementDrops: DropsString;
    now: number;
    signature?: string;
  },
): ChannelTransition => {
  const { cumulativeDrops, idleMs = DEFAULT_CHANNEL_IDLE_CLOSE_MS, minIncrementDrops, now } = input;

  if (state.finalizedAt !== null) {
    return {
      result: { ok: false, previousDrops: state.cumulativeDrops, reason: 'finalized' },
      state,
    };
  }

  const prev = BigInt(state.cumulativeDrops);
  const next = BigInt(cumulativeDrops);
  const minInc = BigInt(minIncrementDrops);

  if (next <= prev) {
    return {
      result: { ok: false, previousDrops: state.cumulativeDrops, reason: 'replay' },
      state,
    };
  }

  if (next - prev < minInc) {
    return {
      result: { ok: false, previousDrops: state.cumulativeDrops, reason: 'insufficient' },
      state,
    };
  }

  const nextAlarmAt = now + Math.max(1000, idleMs);

  return {
    result: { nextAlarmAt, ok: true, previousDrops: state.cumulativeDrops },
    state: {
      ...state,
      autoCloseAt: nextAlarmAt,
      autoClosePending: false,
      cumulativeDrops: dropsString(next),
      lastSignature: input.signature ?? state.lastSignature,
      updatedAt: now,
    },
  };
};

export const finalizeChannelState = (
  state: PaymentChannelDoState,
  now: number,
): FinalizeTransition =>
  state.finalizedAt !== null
    ? { changed: false, state }
    : {
        changed: true,
        state: {
          ...state,
          autoCloseAt: null,
          autoClosePending: false,
          finalizedAt: now,
          updatedAt: now,
        },
      };

export type ChannelAlarmOutcome =
  | { cumulativeDrops: DropsString; finalized: true; lastSignature: string | null }
  | { finalized: false };

export type AlarmTransition = { outcome: ChannelAlarmOutcome; state: PaymentChannelDoState };

/**
 * Triggered when the Durable Object wakes from hibernation on its idle Alarm.
 * Finalizes the channel against further vouchers and flags the highest claim for collector settlement.
 */
export const handleChannelAlarm = (state: PaymentChannelDoState, now: number): AlarmTransition => {
  if (
    state.finalizedAt !== null ||
    state.autoCloseAt === null ||
    now < state.autoCloseAt ||
    BigInt(state.cumulativeDrops) <= 0n
  ) {
    return { outcome: { finalized: false }, state };
  }

  return {
    outcome: {
      cumulativeDrops: state.cumulativeDrops,
      finalized: true,
      lastSignature: state.lastSignature,
    },
    state: {
      ...state,
      autoCloseAt: null,
      autoClosePending: true,
      finalizedAt: now,
      updatedAt: now,
    },
  };
};

/** The untrusted JSON shape one RPC call carries; `advance` parses it into branded drops before it transitions. */
export type PaymentChannelAdvanceInput = {
  cumulativeDrops: string;
  idleMs?: number;
  minIncrementDrops: string;
  now?: number;
  signature?: string;
};

/** The typed RPC surface of one channel's Durable Object. */
export type PaymentChannelDoStub = {
  advance: (input: PaymentChannelAdvanceInput) => Promise<AdvanceDoResult>;
  finalize: (at?: number) => Promise<boolean>;
  read: () => Promise<PaymentChannelDoState>;
};

export const channelStubKey = (network: string, channelId: string) =>
  `${network}:${channelId.toUpperCase()}`;

/**
 * Adapts per-channel SQLite Durable Object stubs into `MppStore`, giving each `(network, channelId)` single-threaded
 * serialized state, zero D1 write overhead, and automatic idle Alarm triggers while keeping D1 for charge replay keys.
 */
export const durableChannelMppStore = ({
  getStub,
  idleMs = DEFAULT_CHANNEL_IDLE_CLOSE_MS,
  replayStore,
}: {
  getStub: (name: string) => PaymentChannelDoStub;
  idleMs?: number;
  replayStore: Pick<MppStore, 'claimReplay' | 'releaseReplay'>;
}): MppStore => ({
  advanceChannelMark: async ({
    channelId,
    cumulativeDrops,
    minIncrementDrops,
    network,
  }): Promise<ChannelMarkOutcome> => {
    const result = await getStub(channelStubKey(network, channelId)).advance({
      cumulativeDrops: dropsString(cumulativeDrops),
      idleMs,
      minIncrementDrops: dropsString(minIncrementDrops),
    });

    return result.ok
      ? { ok: true, previousDrops: BigInt(result.previousDrops) }
      : { ok: false, previousDrops: BigInt(result.previousDrops), reason: result.reason };
  },
  claimReplay: replayStore.claimReplay,
  finalizeChannel: (network, channelId) => getStub(channelStubKey(network, channelId)).finalize(),
  readChannelMark: async (network, channelId) => {
    const state = await getStub(channelStubKey(network, channelId)).read();

    if (state.updatedAt === 0 && state.finalizedAt === null && state.cumulativeDrops === '0') {
      return null;
    }

    return {
      cumulativeDrops: BigInt(state.cumulativeDrops),
      finalized: state.finalizedAt !== null,
    };
  },
  releaseReplay: replayStore.releaseReplay,
});
