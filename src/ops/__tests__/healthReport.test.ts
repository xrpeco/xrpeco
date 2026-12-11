import { expect, test } from 'vite-plus/test';
import { healthReport } from '../healthReport.ts';

const now = new Date('2026-11-21T00:00:00Z');
const secondsAgo = (seconds: number) => new Date(now.getTime() - seconds * 1000);

const healthy = {
  failed: [],
  faucetSpendable: null,
  ledgerClosedAt: secondsAgo(10),
  models: null,
  now,
  rules: null,
  turnBudgetHigh: false,
};

// Ledgers close every 3–5 seconds, so a validated ledger over a minute old means our node stopped following.
test('an unreadable or stale ledger is down', () => {
  expect(healthReport(healthy)).toEqual({ ok: true, problems: [], status: 'up', warnings: [] });
  expect(healthReport({ ...healthy, ledgerClosedAt: secondsAgo(60) }).status).toBe('up');
  expect(healthReport({ ...healthy, ledgerClosedAt: secondsAgo(61) })).toMatchObject({
    ok: false,
    problems: ['ledger_stale'],
    status: 'down',
  });
  expect(healthReport({ ...healthy, ledgerClosedAt: null })).toMatchObject({
    problems: ['ledger_unreachable'],
    status: 'down',
  });
});

// Money still moves without D1 or a full faucet, so these degrade without failing the monitor.
// The faucet is low below 50 XRP: two 25 XRP drips.
test('a failed binding or low faucet is degraded, not down', () => {
  expect(healthReport({ ...healthy, failed: ['d1'], faucetSpendable: 49_999_999n })).toEqual({
    ok: true,
    problems: [],
    status: 'degraded',
    warnings: ['d1_down', 'faucet_low'],
  });
  expect(healthReport({ ...healthy, faucetSpendable: 50_000_000n }).status).toBe('up');
});

// The relay budget is a cost signal: a high monthly egress degrades the monitor, never fails it.
test('a high relay budget is degraded, not down', () => {
  expect(healthReport({ ...healthy, turnBudgetHigh: true })).toEqual({
    ok: true,
    problems: [],
    status: 'degraded',
    warnings: ['turn_budget_high'],
  });
});

// An unknown model id fails every chat request; a model that started charging bills the gateway's OpenRouter key.
test('a lost or no longer free chat model is degraded, and an unanswered check warns of nothing', () => {
  expect(healthReport({ ...healthy, models: { missing: [], paid: [] } }).status).toBe('up');
  expect(healthReport({ ...healthy, models: { missing: ['a:free'], paid: ['b:free'] } })).toEqual({
    ok: true,
    problems: [],
    status: 'degraded',
    warnings: ['ai_model_missing', 'ai_model_not_free'],
  });
});

// The validators change these by pseudo-transaction; the app's reserve figures and transactions assume them.
test('a reserve vote, a missing amendment or a set-aside validator is degraded', () => {
  const rules = {
    baseFee: 10n,
    disabledValidators: 0,
    missingAmendments: [],
    reserveBase: 1_000_000n,
    reserveIncrement: 200_000n,
    validatorLeaving: false,
  };

  expect(healthReport({ ...healthy, rules }).status).toBe('up');
  expect(
    healthReport({
      ...healthy,
      rules: {
        ...rules,
        missingAmendments: ['TokenEscrow'],
        reserveIncrement: 100_000n,
        validatorLeaving: true,
      },
    }),
  ).toMatchObject({
    status: 'degraded',
    warnings: ['reserve_changed', 'amendment_missing:TokenEscrow', 'validators_set_aside'],
  });
});
