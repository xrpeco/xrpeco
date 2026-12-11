import { defineDurableState } from 'void/durable';
import {
  advanceChannelState,
  finalizeChannelState,
  handleChannelAlarm,
  INITIAL_PAYMENT_CHANNEL_STATE,
  parseDrops,
  type PaymentChannelAdvanceInput,
  type PaymentChannelDoState,
} from '../src/call/paymentChannelState.ts';

/**
 * SQLite-backed Durable Object (one instance per `network:channelId`) for MPP `session` cumulative vouchers.
 * Void runs RPC methods strictly one at a time, hibernates between calls at $0 compute, and wakes on `alarm()`
 * to finalize idle channels automatically without cron polling.
 */
export const PaymentChannelSession = defineDurableState({
  async alarm(context) {
    const { state } = handleChannelAlarm(context.state, Date.now());

    context.state = state;
    await context.deleteAlarm();
  },
  initialState: { ...INITIAL_PAYMENT_CHANNEL_STATE } satisfies PaymentChannelDoState,
  methods: {
    async advance(context, input: PaymentChannelAdvanceInput) {
      // The RPC argument is untrusted JSON: parse the two drop counts once, then the transition trusts them.
      const { result, state } = advanceChannelState(context.state, {
        cumulativeDrops: parseDrops(input.cumulativeDrops),
        idleMs: input.idleMs,
        minIncrementDrops: parseDrops(input.minIncrementDrops),
        now: input.now ?? Date.now(),
        signature: input.signature,
      });

      if (result.ok) {
        context.state = state;
        await context.setAlarm(result.nextAlarmAt);
      }

      return result;
    },
    async finalize(context, at?: number) {
      const { changed, state } = finalizeChannelState(context.state, at ?? Date.now());

      if (changed) {
        context.state = state;
        await context.deleteAlarm();
      }

      return changed;
    },
    read(context) {
      return { ...context.state };
    },
  },
  name: 'payment-channel-session',
});

export default PaymentChannelSession;
