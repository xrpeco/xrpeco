import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { DAMAGE_REPORTS, SCENARIO_QUAKE_RECORD } from '../../demo/damageReports.ts';
import { DISASTER_ZONES, MOCK_HOUSEHOLDS } from '../../demo/scenario.ts';
import { scaleLabel } from '../../disaster/quake.ts';
import { answer, attest } from '../../test/oracleAnswer.ts';
import { readMemo } from '../../xrpl/meaning.ts';
import { buildDisbursementEscrows, evaluateEligibility, findZone } from '../engine.ts';
import {
  assessWards,
  buildAttestation,
  checkAttestation,
  sha256Hex,
  verifyOracle,
  wardOf,
  wardScale,
} from '../oracle.ts';
import { ORACLE_SCENARIO as scenario } from '../verify.ts';
import { readWeather } from '../weather.ts';
import { weatherFetch } from './weatherFixture.ts';

const MEMO = { act: 1, donor: 'national', event: 'JMA-2026-TOKYO-BAY-M71-D2' };

const memoFor = (orc: string | undefined, zone = 'sumida-kyojima') =>
  JSON.stringify(orc === undefined ? { ...MEMO, zone } : { ...MEMO, orc, zone });

const failing = (memo: string, attestation: string | null) =>
  verifyOracle({ attestation, memo, scenario })
    .checks.filter((item) => !item.ok)
    .map(({ field }) => field);

test('each report goes to the ward its coordinates fall in, and one outside every ward to none', () => {
  expect(
    DAMAGE_REPORTS.filter((report) => wardOf(report, DISASTER_ZONES) === null).map(({ id }) => id),
  ).toEqual(['r21']);

  for (const zone of DISASTER_ZONES) {
    expect(DAMAGE_REPORTS.some((report) => wardOf(report, DISASTER_ZONES) === zone.id)).toBe(true);
  }
});

test('the quake record gives each ward the intensity the scenario shows for it', () => {
  for (const zone of DISASTER_ZONES) {
    expect(
      scaleLabel(wardScale(scenario.wardNames[zone.code], SCENARIO_QUAKE_RECORD.points)!),
    ).toBe(zone.jmaIntensity);
  }
});

test('the AI counts are summed per ward without repeats and agree with the tally on every statute ground', () => {
  const wards = assessWards({
    extractions: JSON.parse(answer()).reports,
    points: SCENARIO_QUAKE_RECORD.points,
    reports: DAMAGE_REPORTS,
    residentReports: null,
    scenario,
  });

  expect(wards.map(({ ai, zone }) => [zone, ai.lost, ai.halfDestroyed, ai.uninhabitable])).toEqual([
    ['sumida-kyojima', 405, 290, 90],
    ['koto-toyosu', 60, 38, 30],
    ['taito-asakusa', 105, 60, 30],
    ['edogawa-hirai', 12, 40, 60],
    ['chiyoda-marunouchi', 0, 2, 0],
  ]);
  expect(wards.every((ward) => ward.agree)).toBe(true);
  // ward-score/1 for Sumida: 25 × (60 − 40) / 30 + 60 × min(1, 580 / 100) + 15 × 0.
  expect(wards[0]!.score).toBe(77);
});

test('a miscount that changes a ward’s statute ground is a disagreement, not a new rule', () => {
  // 2 instead of 7 destroyed homes in Hirai leaves Edogawa under the Support Act's ten (Item 2): Item 3 instead.
  const wards = assessWards({
    extractions: JSON.parse(answer({ r16: [2, 20, 0] })).reports,
    points: SCENARIO_QUAKE_RECORD.points,
    reports: DAMAGE_REPORTS,
    residentReports: null,
    scenario,
  });
  const edogawa = wards.find((ward) => ward.zone === 'edogawa-hirai')!;

  expect([edogawa.aiGround.supportAct, edogawa.tallyGround.supportAct, edogawa.agree]).toEqual([
    3,
    2,
    false,
  ]);
});

test('an answer that is not the counts records no attestation', () => {
  expect(attest('The reports describe heavy damage.')).toBeNull();
  expect(attest(JSON.stringify({ reports: [{ id: 'r01', lost: -1 }] }))).toBeNull();
  // What Llama 3.3 answered before the schema required one entry per report.
  expect(attest('{"reports":[]}')).toBeNull();
});

test('an attestation recomputes from its own text, and an edited one does not', () => {
  const text = attest();

  expect(checkAttestation(text, scenario).filter((item) => !item.ok)).toEqual([]);

  // A forger who swaps the model's answer and recomputes every ward still cannot match the answer's recorded hash.
  const edited = JSON.parse(text);
  edited.output.raw = answer({ r16: [9, 20, 0] });
  edited.wards = JSON.parse(attest(edited.output.raw)).wards;

  expect(
    checkAttestation(JSON.stringify(edited), scenario)
      .filter((item) => !item.ok)
      .map(({ field }) => field),
  ).toEqual(['output']);

  const reworded = JSON.parse(text);
  reworded.input.reports[0].text = 'Kyojima 2-chome: 300 homes destroyed.';

  expect(
    checkAttestation(JSON.stringify(reworded), scenario)
      .filter((item) => !item.ok)
      .map(({ field }) => field),
  ).toEqual(['request']);
});

test('a grant memo names the attestation: PASS when it matches and agrees, NOT_RECORDED before the oracle', () => {
  const text = attest();

  expect(verifyOracle({ attestation: text, memo: memoFor(sha256Hex(text)), scenario })).toEqual({
    agreement: {
      agrees: true,
      ai: 'Relief Act 1 / Support Act 1',
      tally: 'Relief Act 1 / Support Act 1',
      zone: 'sumida-kyojima',
    },
    checks: expect.any(Array),
    verdict: 'PASS',
  });
  expect(verifyOracle({ attestation: text, memo: memoFor(undefined), scenario })).toEqual({
    checks: [],
    verdict: 'NOT_RECORDED',
  });
  expect(verifyOracle({ attestation: null, memo: null, scenario }).verdict).toBe('NOT_RECORDED');
});

test('a memo whose attestation is missing or different is DIVERGED', () => {
  const text = attest();

  expect(failing(memoFor(sha256Hex(text)), null)).toEqual(['anchor']);
  expect(failing(memoFor('0'.repeat(64)), text)).toEqual(['anchor']);
  expect(verifyOracle({ attestation: text, memo: memoFor('0'.repeat(64)), scenario })).toEqual({
    checks: expect.any(Array),
    verdict: 'DIVERGED',
  });
});

test('another event’s attestation is DIVERGED even when the memo carries its hash', () => {
  const other = buildAttestation({
    createdAt: '2026-12-10T00:00:00.000Z',
    gateway: 'ai',
    raw: answer(),
    residentReports: { 'sumida-kyojima': 2 },
    scenario: { ...scenario, event: 'JMA-2026-OTHER' },
  })!;

  expect(failing(memoFor(sha256Hex(other)), other)).toEqual(['event']);
});

test('an AI miscount that gives a ward other statute grounds is a note beside PASS, never DIVERGED', () => {
  const miscounted = attest(answer({ r16: [2, 20, 0] }));
  const memo = memoFor(sha256Hex(miscounted), 'edogawa-hirai');

  expect(failing(memo, miscounted)).toEqual([]);
  expect(verifyOracle({ attestation: miscounted, memo, scenario })).toMatchObject({
    agreement: {
      agrees: false,
      // Edogawa has no Relief Act ground either way; 2 destroyed homes instead of 7 move its Support Act item.
      ai: 'Relief Act - / Support Act 3',
      tally: 'Relief Act - / Support Act 2',
      zone: 'edogawa-hirai',
    },
    verdict: 'PASS',
  });
  expect(
    verifyOracle({ attestation: miscounted, memo: memoFor(sha256Hex(miscounted)), scenario }),
  ).toMatchObject({ agreement: { agrees: true }, verdict: 'PASS' });
});

test('every grant memo carries the full attestation hash within the ledger’s 1 KB', () => {
  const orc = sha256Hex(attest());

  for (const household of MOCK_HOUSEHOLDS) {
    const result = evaluateEligibility(household, findZone(household.zoneId)!);
    const escrows = buildDisbursementEscrows({
      now: new Date('2026-12-10T06:00:00Z'),
      oracle: orc,
      person: 'C'.repeat(32),
      result,
    });

    for (const { createTx } of escrows) {
      expect(readMemo(createTx, 'relief', v.object({ orc: v.string() }))?.orc).toBe(orc);
    }
  }
});

const scores = (scale: number, lost: number, residents: number | null) =>
  assessWards({
    extractions: DAMAGE_REPORTS.map(({ id }) => ({
      duplicateOf: '',
      halfDestroyed: 0,
      id,
      lost,
      uninhabitable: 0,
    })),
    points: Object.values(scenario.wardNames).map((addr) => ({ addr, scale })),
    reports: DAMAGE_REPORTS,
    residentReports:
      residents === null
        ? null
        : Object.fromEntries(DISASTER_ZONES.map(({ id }) => [id, residents])),
    scenario,
  }).map(({ score }) => score);

test('the fused score stays within 0 to 100 whatever the intensity, counts and resident reports', () => {
  // Intensity above 7 (P2P 70), a million destroyed homes per report and a hundred resident reports: every term caps.
  expect(scores(99, 1_000_000, 100)).toEqual([100, 100, 100, 100, 100]);
  // Intensity 1 (P2P 10), nothing counted and no resident report read: every term is 0.
  expect(scores(10, 0, null)).toEqual([0, 0, 0, 0, 0]);
});

test('quoting the weather drops it from the unavailable sources and changes no ward score', async () => {
  const weather = await readWeather({ lat: 35.71, lng: 139.8 }, weatherFetch);
  const build = (quoted: typeof weather) =>
    JSON.parse(
      buildAttestation({
        createdAt: '2026-12-10T00:00:00.000Z',
        gateway: 'ai',
        raw: answer(),
        residentReports: {},
        scenario,
        weather: quoted,
      })!,
    );

  const without = build(null);
  const withWeather = build(weather);

  expect(without.unavailable).toContain('weather');
  expect(withWeather.unavailable).not.toContain('weather');
  expect(withWeather.wards).toEqual(without.wards);
});
