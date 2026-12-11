import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { encode } from 'xrp-dev/codec';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../../demo/scenario.ts';
import { readMemo } from '../../xrpl/meaning.ts';
import {
  buildClaimTx,
  buildDisbursementEscrows,
  evaluateEligibility,
  findHousehold,
  findZone,
  type LedgerGrant,
} from '../engine.ts';
import { verifyGrant } from '../verify.ts';

// The app stamped CancelAfter at 2026-12-10T06:00:00Z; the ledger closed the EscrowCreate 4 seconds later.
const stampedAt = Date.parse('2026-12-10T06:00:00Z') / 1000;

// What the ledger holds for Household A's national layer, written out as an explorer would show it: the state's half
// of 1,125,000 yen (3,560.13 RLUSD at 158 yen), 1/10000 of it on testnet, for the donor's 180-second demo window or its
// 30-day production one.
const honestGrant = (fullTerm = false): LedgerGrant => ({
  lockedRlusd: 0.36,
  cancelAfterUnix: stampedAt + (fullTerm ? 30 * 86_400 : 180),
  condition: 'A02580204BB06F8E4E3A7715D201D573D0AA423762E55DABD61A2C02278FA56CC6D294E0810120',
  createHash: 'A'.repeat(64),
  createdAtUnix: stampedAt + 4,
  donorId: 'national',
  donorTitle: '',
  householdId: 'hh-sato',
  householdName: '',
  id: 'E'.repeat(64),
  memo: JSON.stringify({
    act: 1,
    damage: 'destroyed',
    donor: 'national',
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    govHash: 'B594CCDC76D5AFC7',
    plan: 'rent',
    use: 'Rebuilding the household’s life',
    yen: 562_500,
    zone: 'sumida-kyojima',
  }),
  owner: DONOR_LAYERS[0]!.wallet,
  sequence: 1,
  settleHash: null,
  status: 'escrowed',
  useRestriction: '',
  zoneName: '',
});

const failing = (grant: LedgerGrant) =>
  verifyGrant(grant)
    .checks.filter((check) => !check.ok)
    .map((check) => check.field);

test('an escrow built from the public rules verifies, even a few seconds after the app stamped it', () => {
  const result = verifyGrant(honestGrant());

  expect(result.verdict).toBe('PASS');
  expect(result.checks.map((check) => check.field)).toEqual([
    'amount',
    'condition',
    'cancelAfter',
    'memo',
  ]);
});

// Testnet escrows made while the earlier lock scale was 1/1000 carry the same memo and rule amount.
test('an escrow locked at the earlier 1/1000 scale is labelled, not passed and not diverged', () => {
  const earlier = { ...honestGrant(), lockedRlusd: 3.56 };
  const result = verifyGrant(earlier);

  expect(result.verdict).toBe('EARLIER_SCALE');
  expect(failing(earlier)).toEqual(['amount']);
});

test('the earlier scale excuses only the amount, and only to the cent', () => {
  expect(verifyGrant({ ...honestGrant(), lockedRlusd: 3.57 }).verdict).toBe('DIVERGED');
  expect(verifyGrant({ ...honestGrant(), condition: null, lockedRlusd: 3.56 }).verdict).toBe(
    'DIVERGED',
  );
});

test('each tampered field is named in the divergence', () => {
  const honest = honestGrant();

  expect(failing({ ...honest, lockedRlusd: honest.lockedRlusd + 1 })).toEqual(['amount']);
  expect(failing({ ...honest, lockedRlusd: 0.360001 })).toEqual(['amount']);
  expect(failing({ ...honest, condition: null })).toEqual(['condition']);
  expect(failing({ ...honest, condition: 'A0258020' + 'B'.repeat(10) })).toEqual(['condition']);
  expect(failing({ ...honest, cancelAfterUnix: honest.cancelAfterUnix + 3600 })).toEqual([
    'cancelAfter',
  ]);
  expect(failing({ ...honest, memo: honest.memo!.replace('"national"', '"metro"') })).toEqual([
    'memo',
  ]);
  expect(
    failing({ ...honest, memo: honest.memo!.replace('"yen":562500', '"yen":600000') }),
  ).toEqual(['memo']);
  expect(failing({ ...honest, memo: honest.memo!.replace('"act":1', '"act":2') })).toEqual([
    'memo',
  ]);
  expect(failing({ ...honest, memo: null })).toEqual(['memo']);
});

test('an escrow the rules would never create diverges on eligibility', () => {
  // Household E's home is only partly damaged: neither the Act nor any donor's criteria pays it.
  const result = verifyGrant({ ...honestGrant(), householdId: 'hh-takahashi' });

  expect(result.verdict).toBe('DIVERGED');
  expect(result.checks.map((check) => [check.field, check.ok])).toEqual([['eligibility', false]]);
});

test('an escrow cut for the donor’s production window verifies against that window, not the demo one', () => {
  expect(verifyGrant(honestGrant(true)).verdict).toBe('PASS');
});

// Household C's half-destroyed home in Taito, where the Disaster Relief Act applies: the international pool's published
// area and classes both take it in. 300,000 yen is 1,898.73 RLUSD; testnet locks 1/10000 for the pool's 60 seconds.
const poolGrant = (householdId = 'hh-nguyen'): LedgerGrant => ({
  ...honestGrant(),
  cancelAfterUnix: stampedAt + 60,
  donorId: 'global',
  householdId,
  lockedRlusd: 0.19,
  memo: JSON.stringify({
    act: 1,
    damage: 'half',
    donor: 'global',
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    person: '0123456789ABCDEF0123456789ABCDEF',
    plan: 'undecided',
    use: 'Emergency supplies',
    yen: 300_000,
    zone: 'taito-asakusa',
  }),
  owner: DONOR_LAYERS[2]!.wallet,
});

test('a grant inside its donor’s published conditions verifies; one outside them diverges on eligibility', () => {
  expect(verifyGrant(poolGrant()).verdict).toBe('PASS');

  // Household A's home is destroyed, outside the pool's classes; Household D's ward (Edogawa) is outside its area.
  for (const id of ['hh-sato', 'hh-suzuki']) {
    const household = findHousehold(id)!;
    const pool = evaluateEligibility(household, findZone(household.zoneId)!).grants[2]!;

    expect(verifyGrant(poolGrant(id))).toEqual({
      checks: [{ actual: '0.19 RLUSD', expected: pool.reason, field: 'eligibility', ok: false }],
      verdict: 'DIVERGED',
    });
  }
});

test('the memo’s display text may be in another language, the commitments in it may not', () => {
  const honest = honestGrant();
  const memo = v.parse(v.record(v.string(), v.unknown()), JSON.parse(honest.memo!));

  expect(
    failing({ ...honest, memo: JSON.stringify({ ...memo, use: '生活再建基本資金' }) }),
  ).toEqual([]);
  expect(failing({ ...honest, memo: JSON.stringify({ ...memo, use: '' }) })).toEqual(['memo']);
  expect(
    failing({ ...honest, memo: JSON.stringify({ ...memo, govHash: 'FFFFFFFFFFFFFFFF' }) }),
  ).toEqual(['memo']);
});

// Since the memo carries the keyed resident commitment (`person`) instead of the unkeyed hash, the verifier, who holds
// no key, checks its form; every other field is compared as before.
const keyedGrant = (person: string | null): LedgerGrant => ({
  ...honestGrant(),
  memo: JSON.stringify({
    act: 1,
    damage: 'destroyed',
    donor: 'national',
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
    person,
    plan: 'rent',
    use: 'Rebuilding the household’s life',
    yen: 562_500,
    zone: 'sumida-kyojima',
  }),
});

test('a grant carrying the keyed resident commitment verifies without the key; a commitment of the wrong form does not', () => {
  expect(verifyGrant(keyedGrant('0123456789ABCDEF0123456789ABCDEF')).verdict).toBe('PASS');
  expect(failing(keyedGrant('B594CCDC76D5AFC7'))).toEqual(['memo']);
  expect(failing(keyedGrant(null))).toEqual(['memo']);
});

const relief = v.object({
  Memos: v.tuple([v.object({ Memo: v.object({ MemoData: v.string() }) })]),
});

test('every relief memo stays within the ledger’s 1 KB of serialized Memos', () => {
  const sizes = MOCK_HOUSEHOLDS.flatMap((household) =>
    buildDisbursementEscrows({
      now: new Date(stampedAt * 1000),
      result: evaluateEligibility(household, findZone(household.zoneId)!),
    }).map(({ createTx }) => encode({ Memos: v.parse(relief, createTx).Memos }).length / 2 - 2),
  );

  expect(sizes).toHaveLength(7);
  expect(Math.max(...sizes)).toBeLessThanOrEqual(1024);
});

test('the release cites the eligibility credential of this disaster', () => {
  const claim = buildClaimTx(
    honestGrant(),
    findHousehold('hh-sato')!.wallet,
    `A0228020${'7'.repeat(64)}`,
  );

  expect(readMemo(claim, 'release', v.looseObject({}))).toEqual({
    credential: 'ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2',
    event: 'JMA-2026-TOKYO-BAY-M71-D2',
  });
});
