import * as v from 'valibot';
import { DONOR_LAYERS } from '../demo/scenario.ts';
import {
  buildDisbursementEscrows,
  evaluateEligibility,
  findHousehold,
  findZone,
  type LedgerGrant,
} from '../relief/engine.ts';
import { attestedTier, buildAttestation, sha256Hex } from '../relief/oracle.ts';
import { ORACLE_SCENARIO as scenario } from '../relief/verify.ts';
import { readMemo } from '../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';

// What a careful reader takes from the scenario's reports: r04, r10 and r15 repeat an earlier report of their ward,
// r06, r11, r18 and r19 give no count of homes, and r21 is outside the five wards.
type Reading = [lost: number, half: number, uninhabitable: number, duplicateOf?: string];

const READING = {
  r01: [120, 60, 0],
  r02: [95, 0, 0],
  r03: [140, 110, 0],
  r04: [120, 60, 0, 'r01'],
  r05: [50, 120, 90],
  r06: [0, 0, 0],
  r07: [35, 20, 0],
  r08: [25, 18, 0],
  r09: [0, 0, 30],
  r10: [35, 20, 0, 'r07'],
  r11: [0, 0, 0],
  r12: [45, 0, 0],
  r13: [40, 35, 0],
  r14: [20, 25, 30],
  r15: [45, 0, 0, 'r12'],
  r16: [7, 20, 0],
  r17: [5, 20, 60],
  r18: [0, 0, 0],
  r19: [0, 0, 0],
  r20: [0, 2, 0],
  r21: [3, 0, 0],
} satisfies Record<string, Reading>;

export const answer = (changes: Record<string, Reading> = {}) =>
  JSON.stringify({
    reports: Object.entries({ ...READING, ...changes }).map(
      ([id, [lost, halfDestroyed, uninhabitable, duplicateOf = '']]) => ({
        duplicateOf,
        halfDestroyed,
        id,
        lost,
        uninhabitable,
      }),
    ),
  });

export const attest = (raw = answer()) =>
  buildAttestation({
    createdAt: '2026-12-10T00:00:00.000Z',
    gateway: 'ai',
    raw,
    residentReports: { 'sumida-kyojima': 2 },
    scenario,
  })!;

const createdAt = Date.parse('2026-12-10T06:00:00Z') / 1000;

/**
 * Household C's international grant as the server makes it beside `attestation` (sized by its Taito tier, 0 without
 * one), and as the ledger then lists it.
 */
export const tieredGrant = (attestation: string | null): LedgerGrant => {
  const household = findHousehold('hh-nguyen')!;
  const zone = findZone(household.zoneId)!;
  const [planned] = buildDisbursementEscrows({
    now: new Date(createdAt * 1000),
    oracle: attestation === null ? undefined : sha256Hex(attestation),
    person: '0123456789ABCDEF0123456789ABCDEF',
    result: evaluateEligibility(
      household,
      zone,
      DONOR_LAYERS,
      false,
      attestedTier(attestation, zone.id),
    ),
  });

  return {
    cancelAfterUnix: Number(planned!.createTx.CancelAfter) + RIPPLE_EPOCH,
    condition: 'A02580204BB06F8E4E3A7715D201D573D0AA423762E55DABD61A2C02278FA56CC6D294E0810120',
    createHash: 'A'.repeat(64),
    createdAtUnix: createdAt + 4,
    donorId: 'global',
    donorTitle: '',
    householdId: household.id,
    householdName: '',
    id: 'E'.repeat(64),
    lockedRlusd: planned!.lockedRlusd,
    memo: JSON.stringify(readMemo(planned!.createTx, 'relief', v.looseObject({}))),
    owner: DONOR_LAYERS[2]!.wallet,
    sequence: 1,
    settleHash: null,
    status: 'escrowed',
    useRestriction: '',
    zoneName: '',
  };
};
