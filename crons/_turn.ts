import * as v from 'valibot';
import { defineScheduled } from 'void';
import { refreshTurnUsage, turnUsageEnv } from '../src/call/turnUsageStore.ts';

// Hourly (crons/periodic.ts): the analytics figure lags, so a finer grain would not see more egress.
export const recordTurnUsage = defineScheduled(async (_controller, runtimeEnv) => {
  await refreshTurnUsage(new Date(), v.parse(turnUsageEnv, runtimeEnv));
});
