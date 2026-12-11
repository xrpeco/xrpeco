import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../demo/scenario.ts';
import { answer, attest, tieredGrant } from '../../test/oracleAnswer.ts';
import { evaluateEligibility, findHousehold, findZone, type LedgerGrant } from '../engine.ts';
import { attestedTier, severityTier } from '../oracle.ts';
import { verifyGrant } from '../verify.ts';

test('a ward is flagged from a score of 25, and its tier rises at 50 and 75', () => {
  expect([0, 24, 25, 49, 50, 74, 75, 100].map(severityTier)).toEqual([0, 0, 1, 1, 2, 2, 3, 3]);

  const attestation = attest();

  expect(
    ['sumida-kyojima', 'koto-toyosu', 'taito-asakusa', 'edogawa-hirai', 'chiyoda-marunouchi'].map(
      (zone) => attestedTier(attestation, zone),
    ),
  ).toEqual([3, 1, 2, 1, 0]);
  // No attestation, or one that does not assess the ward: tier 0, the flat amount.
  expect([attestedTier(null, 'taito-asakusa'), attestedTier(attestation, 'nowhere')]).toEqual([
    0, 0,
  ]);
});

const nguyen = findHousehold('hh-nguyen')!;

const yenByDonor = (household = nguyen, tier: 0 | 1 | 2 | 3 | null = null) =>
  evaluateEligibility(household, findZone(household.zoneId)!, DONOR_LAYERS, false, tier).grants.map(
    (grant) => grant.amountYen,
  );

test('the tier sizes only the international grant, by its published share and up to its cap', () => {
  // Household C's half-destroyed home: 300,000 yen flat, then 100%, 125%, 150% and 200%, the last held to 500,000.
  expect(([null, 0, 1, 2, 3] as const).map((tier) => yenByDonor(nguyen, tier))).toEqual([
    [0, 0, 300_000],
    [0, 0, 300_000],
    [0, 0, 375_000],
    [0, 0, 450_000],
    [0, 0, 500_000],
  ]);
  // A semi-half-destroyed home's 100,000 yen doubles at tier 3 and stays under the cap.
  expect(yenByDonor({ ...nguyen, damage: 'semi_half' }, 3)).toEqual([0, 0, 200_000]);

  // The statute layers pay every household the same at any tier.
  for (const household of MOCK_HOUSEHOLDS) {
    const flat = yenByDonor(household).slice(0, 2);

    for (const tier of [0, 1, 2, 3] as const) {
      expect(yenByDonor(household, tier).slice(0, 2)).toEqual(flat);
    }
  }
});

const failing = (grant: LedgerGrant, attestation: string | null) =>
  verifyGrant(grant, attestation)
    .checks.filter((check) => !check.ok)
    .map((check) => check.field);

test('a tiered grant verifies from the attestation its memo names, and from nothing else', () => {
  const attestation = attest();
  const grant = tieredGrant(attestation);

  // Taito is tier 2: 450,000 yen, 2,848.10 RLUSD at 158 yen, 0.28 locked on testnet.
  expect(JSON.parse(grant.memo!)).toMatchObject({ rule: 'intl-tier/1', sev: 2, yen: 450_000 });
  expect(grant.lockedRlusd).toBe(0.28);
  expect(verifyGrant(grant, attestation)).toMatchObject({
    checks: [{ field: 'tier', ok: true }, ...Array.from({ length: 4 }, () => ({ ok: true }))],
    verdict: 'PASS',
  });

  // The attestation not read, or another text than the memo's hash: only the tier is left unproven.
  expect(failing(grant, null)).toEqual(['tier']);
  expect(failing(grant, attest(answer({ r12: [90, 0, 0] })))).toEqual(['tier']);

  // A memo claiming a higher tier, with the amount to match, does not recompute.
  const memo = v.parse(v.record(v.string(), v.unknown()), JSON.parse(grant.memo!));
  const raised = {
    ...grant,
    lockedRlusd: 0.32,
    memo: JSON.stringify({ ...memo, sev: 3, yen: 500_000 }),
  };

  expect(failing(raised, attestation)).toEqual(['tier', 'amount', 'memo']);
});

test('a tiered grant made with no attestation pays the flat amount at tier 0, which needs none to verify', () => {
  const grant = tieredGrant(null);

  expect(JSON.parse(grant.memo!)).toMatchObject({ rule: 'intl-tier/1', sev: 0, yen: 300_000 });
  expect(verifyGrant(grant).verdict).toBe('PASS');
  // An attestation published later must not re-tier a grant whose memo names none.
  expect(verifyGrant(grant, attest()).verdict).toBe('PASS');
});

test('a grant made before tiers still verifies by the flat rule, whatever attestation is published', () => {
  const flat = tieredGrant(null);
  const memo = v.parse(v.record(v.string(), v.unknown()), JSON.parse(flat.memo!));
  const before = Object.fromEntries(
    Object.entries(memo).filter(([key]) => key !== 'rule' && key !== 'sev'),
  );
  const old = { ...flat, memo: JSON.stringify(before) };

  expect(verifyGrant(old, attest()).verdict).toBe('PASS');
  expect(verifyGrant(old, null).verdict).toBe('PASS');
});
