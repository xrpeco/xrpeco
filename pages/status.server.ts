import { defineHandler, defineHead, type InferProps } from 'void';
import { kv } from 'void/kv';
import report from '../public/audit/report.json';
import { readStoredTurnUsage } from '../src/call/turnUsageStore.ts';
import type { HealthSnapshot } from '../src/ops/health.ts';
import { HEALTH_HISTORY_KEY } from '../src/ops/status.ts';

export type Props = InferProps<typeof loader>;

// The published audit report is part of the build; only what the page shows of it is sent.
const audit = {
  at: Date.parse(report.generatedAt),
  boxes: report.boxes.length,
  findings: report.mismatches.length + report.diverged.length,
  grants: report.relief.grants,
  verdict: report.verdict,
};

type StoredHealthSnapshot = Omit<HealthSnapshot, 'checkedAtMs' | 'elapsedMs'> & {
  // Pre-rename KV entries stored `at` / `ms` until they age out of the 24-hour ring.
  at?: number;
  checkedAtMs?: number;
  elapsedMs?: number;
  ms?: number;
};

// Snapshots written by crons/_health.ts; KV being down shows as "no data" rather than an error page. The TURN reading is
// written only by a successful Cloudflare analytics read (crons/_turn.ts), so its time shows the token still works.
export const loader = defineHandler(async () => ({
  audit,
  history: (
    (await kv.get<Array<StoredHealthSnapshot>>(HEALTH_HISTORY_KEY).catch(() => null)) ?? []
  ).flatMap(({ at, checkedAtMs, problems, status, warnings }) => {
    const timestamp = checkedAtMs ?? at;

    return timestamp === undefined ? [] : [{ checkedAtMs: timestamp, problems, status, warnings }];
  }),
  turnUsageReadAt: (await readStoredTurnUsage())?.readAt ?? null,
}));

export const head = defineHead(() => ({ title: 'Status' }));
