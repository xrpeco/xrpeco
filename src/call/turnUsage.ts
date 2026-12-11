import * as v from 'valibot';

// Cloudflare bills relayed bytes in decimal GB against a 1,000 GB monthly free allowance. The relay is switched off at
// this reading, but credentials handed out before then relay for up to 3 h more, plus up to 1 h of reading lag
// (routes/api/call/ice.ts TURN_TTL_SECONDS, crons/_turn.ts). 200 GB over those 4 h is about 110 Mbps, or some 440
// video streams at the 250 kbps cap (src/call/bitrate.ts), before any byte is billed.
export const TURN_MONTHLY_BUDGET_BYTES = 800 * 1e9;

const WARN_SHARE = 0.8;

// A reading this old is ignored, so a dead analytics token cannot keep the relay switched off.
const STALE_MS = 3 * 24 * 60 * 60 * 1000;

export type TurnUsage = { bytes: number; readAt: number };

// ponytail: one TURN key today; `limit` caps the sum at that many key groups.
export const TURN_EGRESS_QUERY = `query TurnEgress($accountId: string, $dateFrom: Date, $dateTo: Date) {
  viewer {
    accounts(filter: { accountTag: $accountId }) {
      callsTurnUsageAdaptiveGroups(filter: { date_geq: $dateFrom, date_leq: $dateTo }, limit: 100) {
        dimensions { keyId }
        sum { egressBytes }
      }
    }
  }
}`;

export const turnEgressResponse = v.object({
  data: v.object({
    viewer: v.object({
      accounts: v.array(
        v.object({
          callsTurnUsageAdaptiveGroups: v.array(
            v.object({ sum: v.object({ egressBytes: v.number() }) }),
          ),
        }),
      ),
    }),
  }),
});

type TurnEgressResponse = v.InferOutput<typeof turnEgressResponse>;

const sameUtcMonth = (a: Date, b: Date) =>
  a.getUTCFullYear() === b.getUTCFullYear() && a.getUTCMonth() === b.getUTCMonth();

// Only a reading taken this month counts: the analytics figure is month-to-date.
const currentReading = (usage: TurnUsage | null, now: Date) => {
  if (usage === null) {
    return null;
  }

  const readAt = new Date(usage.readAt);
  const fresh = now.getTime() - usage.readAt <= STALE_MS;

  return fresh && sameUtcMonth(readAt, now) ? usage : null;
};

export const isTurnRelayLimited = (usage: TurnUsage | null, now: Date) => {
  const reading = currentReading(usage, now);

  return reading !== null && reading.bytes >= TURN_MONTHLY_BUDGET_BYTES;
};

export const isTurnBudgetHigh = (usage: TurnUsage | null, now: Date) => {
  const reading = currentReading(usage, now);

  return reading !== null && reading.bytes >= TURN_MONTHLY_BUDGET_BYTES * WARN_SHARE;
};

// Null when the token cannot see the account (or sees several): the stored reading is kept.
export const egressBytesFromResponse = (response: TurnEgressResponse): number | null => {
  const { accounts } = response.data.viewer;

  if (accounts.length !== 1) {
    return null;
  }

  const [account] = accounts;

  return account.callsTurnUsageAdaptiveGroups.reduce(
    (sum, group) => sum + group.sum.egressBytes,
    0,
  );
};

// The analytics window is calendar days in UTC; the first of the month to today.
export const monthToDate = (now: Date) => {
  const today = now.toISOString().slice(0, 10);

  return { dateFrom: `${today.slice(0, 8)}01`, dateTo: today };
};
