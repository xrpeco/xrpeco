import { defineHandler } from 'void';
import { checkHealth } from '../../src/ops/health.ts';

// For an uptime monitor: 503 only when the ledger cannot be read; `status: "degraded"` names a failed binding or a low
// faucet while money still moves. Holds no secrets.
export const GET = defineHandler(async (c) => {
  const report = await checkHealth();

  return c.json(report, report.ok ? 200 : 503, { 'cache-control': 'no-store' });
});
