import * as v from 'valibot';
import { defineScheduled } from 'void';
import { kv } from 'void/kv';
import { checkHealth, healthEnv, type HealthSnapshot } from '../src/ops/health.ts';
import { HEALTH_HISTORY_KEY, HEALTH_HISTORY_LENGTH } from '../src/ops/status.ts';

// Every 10 minutes (crons/periodic.ts): 144 KV writes a day, well inside the Free plan's 1000.
export const recordHealth = defineScheduled(async (_controller, runtimeEnv) => {
  const snapshot = await checkHealth(v.parse(healthEnv, runtimeEnv));

  // ponytail: read-modify-write on one key; two overlapping runs can drop a snapshot, which an uptime figure survives.
  const history = (await kv.get<Array<HealthSnapshot>>(HEALTH_HISTORY_KEY).catch(() => null)) ?? [];

  await kv.put(HEALTH_HISTORY_KEY, [...history, snapshot].slice(-HEALTH_HISTORY_LENGTH));
});
