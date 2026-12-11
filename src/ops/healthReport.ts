import { REFILL_BELOW } from '../xrpl/faucet.ts';
import { type LedgerRules, rulesWarnings } from '../xrpl/ledgerRules.ts';

// Ledgers close every 3–5 seconds; a minute without a new validated one means the node stopped following.
const STALE_MS = 60_000;

export type Binding = 'd1' | 'kv' | 'r2';

type HealthStatus = 'up' | 'degraded' | 'down';

type HealthInput = {
  /** Bindings whose probe failed or timed out. */
  failed: ReadonlyArray<Binding>;
  /** `null` where there is no distribution account (mainnet, or the faucet is not configured). */
  faucetSpendable: bigint | null;
  /** `null` when no node answered. */
  ledgerClosedAt: Date | null;
  /** The chat's OpenRouter models (`readModelStatus`); `null` when OpenRouter was not asked or did not answer. */
  models: { missing: ReadonlyArray<string>; paid: ReadonlyArray<string> } | null;
  now: Date;
  /** What the validators' pseudo-transactions set (src/xrpl/ledgerRules.ts); `null` when it could not be read. */
  rules: LedgerRules | null;
  /** Relay egress is at 80% of its monthly budget; see `src/call/turnUsage.ts`. */
  turnBudgetHigh: boolean;
};

const ledgerProblems = (ledgerClosedAt: Date | null, now: Date) => {
  if (ledgerClosedAt === null) {
    return ['ledger_unreachable'];
  }

  return now.getTime() - ledgerClosedAt.getTime() > STALE_MS ? ['ledger_stale'] : [];
};

/**
 * `down` (503) when the ledger cannot be read: sending, receiving and every balance depend on it. A failed binding,
 * a low faucet or a lost chat model is `degraded` (200): campaigns, safety reports, photos or the chat break, but
 * money still moves.
 */
export const healthReport = ({
  failed,
  faucetSpendable,
  ledgerClosedAt,
  models,
  now,
  rules,
  turnBudgetHigh,
}: HealthInput) => {
  const problems = ledgerProblems(ledgerClosedAt, now);

  const warnings = [
    ...failed.map((binding) => `${binding}_down`),
    ...(faucetSpendable !== null && faucetSpendable < REFILL_BELOW ? ['faucet_low'] : []),
    ...(turnBudgetHigh ? ['turn_budget_high'] : []),
    // A gone model fails every chat request (the chat then answers from lookups only); a paid one bills the gateway's key.
    ...(models && models.missing.length > 0 ? ['ai_model_missing'] : []),
    ...(models && models.paid.length > 0 ? ['ai_model_not_free'] : []),
    ...(rules ? rulesWarnings(rules) : []),
  ];

  const status: HealthStatus =
    problems.length > 0 ? 'down' : warnings.length > 0 ? 'degraded' : 'up';

  return { ok: status !== 'down', problems, status, warnings };
};
