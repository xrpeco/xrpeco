import * as v from 'valibot';
import { DAMAGE_REPORTS, SCENARIO_QUAKE_RECORD, WARD_NAMES_JA } from '../demo/damageReports.ts';
import { DISASTER_ZONES, DONOR_LAYERS, RELIEF_SCENARIO, TOKYO } from '../demo/scenario.ts';
import { utf8FromHex } from '../xrpl/hex.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';
import { formatMicro, toMicro } from '../xrpl/rlusd.ts';
import {
  buildDisbursementEscrows,
  buildTopUpEscrow,
  evaluateEligibility,
  evaluateTopUp,
  findHousehold,
  findZone,
  type LedgerGrant,
  ruleAmountMicro,
  scaledCentMicro,
  TIERED_RULE,
  topUpEventOf,
} from './engine.ts';
import { attestedTier, type OracleScenario, type SeverityTier, verifyOracle } from './oracle.ts';

/**
 * The damage oracle's inputs for this scenario: its wards and tallies, and the synthetic quake record and reports
 * (src/demo/damageReports.ts). The cron asks the model with them (src/relief/oracleRun.ts); Verify recomputes with them.
 */
export const ORACLE_SCENARIO: OracleScenario = {
  event: RELIEF_SCENARIO.eventCode,
  prefecture: TOKYO,
  quake: SCENARIO_QUAKE_RECORD,
  reports: DAMAGE_REPORTS,
  wardNames: WARD_NAMES_JA,
  zones: DISASTER_ZONES,
};

/** The scenario quake's epicentre, for the damage map. */
export const SCENARIO_EPICENTRE = SCENARIO_QUAKE_RECORD.earthquake.hypocenter;

/** Verify's damage-oracle check of one grant's memo against the published attestation (src/relief/oracle.ts). */
export const verifyGrantOracle = ({
  attestation,
  memo,
}: {
  attestation: string | null;
  memo: string | null;
}) => verifyOracle({ attestation, memo, scenario: ORACLE_SCENARIO });

type VerifyField =
  | 'eligibility'
  | 'credentials'
  | 'tier'
  | 'amount'
  | 'condition'
  | 'cancelAfter'
  | 'memo';

export type VerifyCheck = { actual: string; expected: string; field: VerifyField; ok: boolean };

/**
 * `EARLIER_SCALE`: the escrow matches the rules in every field except an amount that is exactly the rule amount at a
 * lock scale this app used before. It was recomputed, not passed: only the current scale's amount is a PASS.
 */
export type GrantVerification = {
  checks: Array<VerifyCheck>;
  verdict: 'DIVERGED' | 'EARLIER_SCALE' | 'PASS';
};

// Testnet lock scales used before TESTNET_RLUSD_SCALE. The memo records the rule's yen,
// not the scale, so each earlier scale has to be named here to be recognised.
const EARLIER_TESTNET_SCALES = [1000];

// The app stamps CancelAfter when it builds the EscrowCreate; the ledger dates the transaction when it closes the
// ledger, a few seconds later (more when a submit is retried).
const CANCEL_AFTER_TOLERANCE_SECONDS = 60;

// The verifier holds no secret, so it checks only the shape of the claim condition (the preimage is derived from the
// server's secret).
const PREIMAGE_SHA256_CONDITION = /^A0258020[0-9A-F]{64}810120$/;

const plannedTx = v.object({
  Amount: v.object({ value: v.string() }),
  CancelAfter: v.number(),
  Memos: v.tuple([v.object({ Memo: v.object({ MemoData: v.string() }) })]),
});

const NONE = '(none)';

const memoFields = v.object({
  act: v.nullable(v.number()),
  damage: v.string(),
  donor: v.string(),
  event: v.string(),
  govHash: v.optional(v.string()),
  orc: v.optional(v.string()),
  person: v.optional(v.string()),
  plan: v.string(),
  rule: v.optional(v.string()),
  sev: v.optional(v.picklist([0, 1, 2, 3])),
  topup: v.optional(v.string()),
  use: v.string(),
  yen: v.number(),
  zone: v.string(),
});

type MemoFields = v.InferOutput<typeof memoFields>;

const parseMemo = (text: string | null) => {
  try {
    const parsed = v.safeParse(memoFields, JSON.parse(text ?? ''));

    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
};

// The memo names the resident by a commitment keyed with the municipality's secret (src/relief/ledger.ts
// residentRefs). The verifier holds no key, so it checks the commitment's form only; the unkeyed `govHash` of grants
// made before it is recomputed from the rules as it always was.
const KEYED_PERSON = /^[0-9A-F]{32}$/;

const sameResident = (ledger: MemoFields, govIdHash: string) =>
  ledger.person === undefined
    ? ledger.govHash === govIdHash.slice(0, 16)
    : ledger.govHash === undefined && KEYED_PERSON.test(ledger.person);

// `use` is display text in the language of whoever built the transaction (the server writes Japanese, a browser may
// compute English), so only its presence is compared; every other field is exact.
const sameMemo = (rules: MemoFields | null, ledger: MemoFields | null, govIdHash: string) =>
  rules !== null &&
  ledger !== null &&
  ledger.use !== '' &&
  rules.act === ledger.act &&
  rules.damage === ledger.damage &&
  rules.donor === ledger.donor &&
  rules.event === ledger.event &&
  sameResident(ledger, govIdHash) &&
  rules.plan === ledger.plan &&
  rules.topup === ledger.topup &&
  rules.rule === ledger.rule &&
  rules.sev === ledger.sev &&
  rules.yen === ledger.yen &&
  rules.zone === ledger.zone;

/**
 * The severity tier a grant whose memo names TIERED_RULE is recomputed with: 0 when the memo names no attestation, else
 * the ward's tier in the attestation `orc` names, read only once that text hashes to `orc` and recomputes with the
 * published code (verifyOracle PASS). Null when the memo names another rule or the attestation does not verify.
 */
const recomputedTier = (
  ledger: MemoFields,
  memo: string | null,
  attestation: string | null,
): SeverityTier | null => {
  if (ledger.rule !== TIERED_RULE) {
    return null;
  }

  if (ledger.orc === undefined) {
    return 0;
  }

  return attestation !== null && verifyGrantOracle({ attestation, memo }).verdict === 'PASS'
    ? attestedTier(attestation, ledger.zone)
    : null;
};

const iso = (unix: number) => new Date(unix * 1000).toISOString();

/**
 * Re-derives what the public rules (evaluateEligibility + buildDisbursementEscrows, or evaluateTopUp for a repeat-disaster
 * top-up, which must find both credentials on the ledger) would have locked for this household from this donor, and
 * compares it with the escrow the ledger holds, as read through this app's API (tools/audit.ts repeats it from a
 * ledger node alone). PASS only when the
 * credentials, amount, claim condition, expiry and memo (statute ground, certificate class, plan, yen, top-up basis) all
 * match. A grant whose memo names TIERED_RULE is sized by its ward's severity tier, recomputed from `attestation` (the
 * published text, null when none was read); its memo without `rule` is the flat rule, which needs no attestation.
 */
export const verifyGrant = (
  grant: LedgerGrant,
  attestation: string | null = null,
): GrantVerification => {
  const household = findHousehold(grant.householdId);
  const zone = household ? findZone(household.zoneId) : undefined;

  // The donor's production window (7-30 days) or the scenario's short one (seconds): whichever the escrow was cut for.
  const donor = DONOR_LAYERS.find((item) => item.id === grant.donorId);
  const term = grant.cancelAfterUnix - grant.createdAtUnix;

  const fullTerm =
    donor !== undefined &&
    Math.abs(term - donor.defaultTermSeconds) <= CANCEL_AFTER_TOLERANCE_SECONDS;

  const ledger = parseMemo(grant.memo);
  const tiered = ledger?.rule !== undefined;
  const tier = ledger && tiered ? recomputedTier(ledger, grant.memo, attestation) : null;

  // A tier that cannot be recomputed fails its own check below; the rest is recomputed at the memo's tier, so only that
  // check names the failure.
  const result =
    household && zone
      ? evaluateEligibility(
          household,
          zone,
          DONOR_LAYERS,
          fullTerm,
          tiered ? (tier ?? ledger.sev ?? 0) : null,
        )
      : null;

  const now = new Date(grant.createdAtUnix * 1000);
  const topUpEvent = topUpEventOf(grant.memo);
  const held = grant.heldEvents ?? [];

  const topUp =
    result && topUpEvent !== null
      ? evaluateTopUp(result, new Set(held), topUpEvent, fullTerm)
      : null;

  const planned = result
    ? topUp
      ? buildTopUpEscrow({ decision: topUp, now, result })
      : buildDisbursementEscrows({ now, result }).find((item) => item.donorId === grant.donorId)
    : undefined;

  if (!result || !planned) {
    const decision = result?.grants.find((item) => item.donorId === grant.donorId);

    return {
      checks: [
        {
          actual: `${grant.lockedRlusd} RLUSD`,
          expected: topUp?.reason ?? decision?.reason ?? NONE,
          field: 'eligibility',
          ok: false,
        },
      ],
      verdict: 'DIVERGED',
    };
  }

  const tx = v.parse(plannedTx, planned.createTx);
  const expectedCancelAfter = tx.CancelAfter + RIPPLE_EPOCH;
  const expectedMemo = utf8FromHex(tx.Memos[0].Memo.MemoData) ?? NONE;
  const rules = parseMemo(expectedMemo);

  // A top-up is recomputed from the two credentials the ledger holds for its household, which must both be there.
  const credentials: Array<VerifyCheck> = topUp
    ? [
        {
          actual: held.length > 0 ? held.join(' + ') : NONE,
          expected: `${topUp.priorEventCode} + ${topUp.eventCode}`,
          field: 'credentials',
          ok: [topUp.priorEventCode, topUp.eventCode].every((event) => held.includes(event)),
        },
      ]
    : [];

  const tierChecks: Array<VerifyCheck> = tiered
    ? [
        {
          actual: `${ledger.rule} sev ${ledger.sev ?? NONE}`,
          expected: tier === null ? '(an attestation that verifies)' : `${TIERED_RULE} sev ${tier}`,
          field: 'tier',
          ok: tier !== null && ledger.rule === TIERED_RULE && ledger.sev === tier,
        },
      ]
    : [];

  const actualMicro = toMicro(String(grant.lockedRlusd));
  const expectedMicro = toMicro(tx.Amount.value);

  const checks: Array<VerifyCheck> = [
    ...credentials,
    ...tierChecks,
    {
      actual: actualMicro === null ? `${grant.lockedRlusd}` : formatMicro(actualMicro),
      expected: tx.Amount.value,
      field: 'amount',
      ok: actualMicro !== null && expectedMicro !== null && actualMicro === expectedMicro,
    },
    {
      actual: grant.condition ?? NONE,
      expected: 'PREIMAGE-SHA-256',
      field: 'condition',
      ok: grant.condition !== null && PREIMAGE_SHA256_CONDITION.test(grant.condition),
    },
    {
      actual: iso(grant.cancelAfterUnix),
      expected: iso(expectedCancelAfter),
      field: 'cancelAfter',
      ok: Math.abs(grant.cancelAfterUnix - expectedCancelAfter) <= CANCEL_AFTER_TOLERANCE_SECONDS,
    },
    {
      actual: grant.memo ?? NONE,
      expected: expectedMemo,
      field: 'memo',
      ok: sameMemo(rules, ledger, result.govIdHash),
    },
  ];

  const amount = checks.find((check) => check.field === 'amount')!;
  const ruleMicro = ruleAmountMicro(grant);

  const earlierScale =
    !amount.ok &&
    checks.every((check) => check === amount || check.ok) &&
    actualMicro !== null &&
    EARLIER_TESTNET_SCALES.some((scale) => scaledCentMicro(ruleMicro, scale) === actualMicro);
  return {
    checks,
    verdict: checks.every((check) => check.ok)
      ? 'PASS'
      : earlierScale
        ? 'EARLIER_SCALE'
        : 'DIVERGED',
  };
};
