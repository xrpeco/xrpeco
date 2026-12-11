import * as v from 'valibot';
import { kv } from 'void/kv';
import {
  egressBytesFromResponse,
  monthToDate,
  TURN_EGRESS_QUERY,
  turnEgressResponse,
  type TurnUsage,
} from './turnUsage.ts';

const TURN_USAGE_KEY = 'call:turn-usage';

export const readStoredTurnUsage = () => kv.get<TurnUsage>(TURN_USAGE_KEY).catch(() => null);

// A cron passes its scheduled bindings: inside a cron on Cloudflare, `void/env` read secrets as unset (crons/relief.ts).
export const turnUsageEnv = v.object({
  CF_ACCOUNT_ID: v.optional(v.string()),
  CF_ANALYTICS_API_TOKEN: v.optional(v.string()),
});

// Without the analytics token nothing is read, so nothing is limited: the relay behaves as before.
// A failed read throws and keeps the stored reading; the cron reports it as a failed job.
export const refreshTurnUsage = async (
  now: Date,
  { CF_ACCOUNT_ID: accountId, CF_ANALYTICS_API_TOKEN: token }: v.InferOutput<typeof turnUsageEnv>,
) => {
  if (!accountId || !token) {
    return;
  }

  const response = await fetch('https://api.cloudflare.com/client/v4/graphql', {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({
      query: TURN_EGRESS_QUERY,
      variables: { accountId, ...monthToDate(now) },
    }),
  });

  if (!response.ok) {
    throw new Error(`TURN usage read failed: HTTP ${response.status}`);
  }

  const parsed = v.safeParse(turnEgressResponse, await response.json());
  const bytes = parsed.success ? egressBytesFromResponse(parsed.output) : null;

  if (bytes === null) {
    throw new Error('TURN usage read failed: an answer without the egress total');
  }

  await kv.put(TURN_USAGE_KEY, { bytes, readAt: now.getTime() });
};
