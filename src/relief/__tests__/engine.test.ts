import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import {
  DISASTER_ZONES,
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  RELIEF_ISSUER,
  TESTNET_RLUSD_SCALE,
  RELIEF_SCENARIO,
  TOKYO,
} from '../../demo/scenario.ts';
import { RLUSD_CURRENCY, RLUSD_TESTNET_ISSUER } from '../../xrpl/escrow.ts';
import { fromHex, hexUtf8 } from '../../xrpl/hex.ts';
import { readMemo } from '../../xrpl/meaning.ts';
import {
  type EscrowGrantStatus,
  budgetLeft,
  budgetLeftMicro,
  buildDisbursementEscrows,
  buildEligibilityCredentialTx,
  coversZone,
  eligibilityExpiry,
  evaluateEligibility,
  findHousehold,
  findZone,
  microToDisplayRlusd,
  openEscrowCount,
  ruleAmountMicro,
  ruleAmountRlusd,
  summarizeDonorFlows,
  testnetLockTotal,
} from '../engine.ts';
import { reliefActGround, supportActGround } from '../law.ts';

const ground = (zoneId: string) => {
  const zone = findZone(zoneId)!;

  return [reliefActGround(zone, TOKYO), supportActGround(zone, TOKYO)];
};

test('a resident ID the municipal register does not hold gets nothing, even in the worst-hit ward', () => {
  const sato = findHousehold('hh-sato')!;
  const zone = findZone(sato.zoneId)!;
  const stranger = evaluateEligibility({ ...sato, mockGovId: 'LIVE-13107-ABCDEF' }, zone);

  expect(stranger.registered).toBe(false);
  expect(stranger.eligible).toBe(false);
  expect(stranger.grants.map((grant) => grant.amountRlusd)).toEqual([0, 0, 0]);
  expect(
    MOCK_HOUSEHOLDS.map((hh) => evaluateEligibility(hh, findZone(hh.zoneId)!).registered),
  ).toEqual(MOCK_HOUSEHOLDS.map(() => true));
});

test('each ward’s statutory ground follows from its own count of damaged homes and Tokyo’s', () => {
  // Sumida 600 lost-home equivalents ≥ 100 (別表第一) and Taito 150 ≥ 100: 第1号. Koto 90 < 150, but Tokyo's 3,193 ≥
  // 2,500 (別表第二) and 90 ≥ 75 (別表第三): 第2号. Edogawa 12 destroyed ≥ 10 and Chiyoda only through Tokyo's 2,102
  // destroyed ≥ 100 come under the Support Act alone.
  expect(DISASTER_ZONES.map((zone) => [zone.id, ...ground(zone.id)])).toEqual([
    ['sumida-kyojima', 1, 1],
    ['koto-toyosu', 2, 1],
    ['taito-asakusa', 1, 1],
    ['edogawa-hirai', null, 2],
    ['chiyoda-marunouchi', null, 3],
  ]);
});

test('each household receives its Article 3 amount, half from each fund, and the international pool pays only its non-statutory aid', () => {
  expect(
    MOCK_HOUSEHOLDS.map((hh) => {
      const result = evaluateEligibility(hh, findZone(hh.zoneId)!);

      return [
        hh.id,
        result.statuteYen,
        result.grants.map((grant) => grant.amountYen),
        result.totalRlusd,
        result.eligible,
      ];
    }),
  ).toEqual([
    // Destroyed, renting, alone: (1,000,000 + 500,000) × 3/4.
    ['hh-sato', 1_125_000, [562_500, 562_500, 0], 7120.26, true],
    // Large-scale half-destroyed, repairing: 500,000 + 1,000,000.
    ['hh-tanaka', 1_500_000, [750_000, 750_000, 0], 9493.68, true],
    // Half-destroyed is outside the Act; the pool's non-statutory aid pays 300,000.
    ['hh-nguyen', 0, [0, 0, 300_000], 1898.73, true],
    // Medium-scale half-destroyed, repairing: 500,000 with no basic part.
    ['hh-suzuki', 500_000, [250_000, 250_000, 0], 3164.56, true],
    // Partly damaged: nothing from anyone.
    ['hh-takahashi', 0, [0, 0, 0], 0, false],
  ]);
});

test('a medium-scale half-destroyed home gets nothing until the household chooses how to rebuild', () => {
  const suzuki = findHousehold('hh-suzuki')!;
  const result = evaluateEligibility({ ...suzuki, plan: 'undecided' }, findZone(suzuki.zoneId)!);

  expect(result.eligible).toBe(false);
  expect(result.grants.map((grant) => grant.amountYen)).toEqual([0, 0, 0]);
});

test('each donor pays only in the wards and for the certificate classes it publishes', () => {
  // The two funds follow the Support Act to every ward it covers; the international pool publishes the narrower area
  // where the Disaster Relief Act applies.
  expect(
    DONOR_LAYERS.map((donor) => [
      donor.id,
      DISASTER_ZONES.filter((zone) => coversZone(donor, zone)).map((zone) => zone.id),
    ]),
  ).toEqual([
    ['national', DISASTER_ZONES.map((zone) => zone.id)],
    ['metro', DISASTER_ZONES.map((zone) => zone.id)],
    ['global', ['sumida-kyojima', 'koto-toyosu', 'taito-asakusa']],
  ]);

  const nguyen = findHousehold('hh-nguyen')!;
  const paid = (zoneId: string, damage = nguyen.damage) =>
    evaluateEligibility({ ...nguyen, damage }, findZone(zoneId)!).grants.map(
      (grant) => grant.amountYen,
    );

  // Household C's half-destroyed home is paid in Koto (Relief Act 第2号) as in Taito, but not in Edogawa, which only
  // the Support Act covers.
  expect(paid('koto-toyosu')).toEqual([0, 0, 300_000]);
  expect(paid('edogawa-hirai')).toEqual([0, 0, 0]);
  // A destroyed home is outside the pool's classes, a half-destroyed one outside the Act's.
  expect(paid('taito-asakusa', 'destroyed')).toEqual([500_000, 500_000, 0]);
});

test('one evaluation never pays a household more than the Article 3 ceiling, however many funds would pay', () => {
  const sato = findHousehold('hh-sato')!;
  const zone = findZone(sato.zoneId)!;
  const [national, metro] = DONOR_LAYERS;
  // Each fund paying the state's half again would take a household past the Act's amount.
  const greedy = [national!, metro!, national!, metro!];

  const paid = (over: Partial<typeof sato>) =>
    evaluateEligibility({ ...sato, ...over }, zone, greedy).grants.map((grant) => [
      grant.amountYen,
      grant.eligible,
    ]);

  // A household of four rebuilding a destroyed home: 3,000,000 yen, the ceiling itself, so the second pair pays nothing.
  expect(paid({ householdSize: 4, plan: 'build_or_buy' })).toEqual([
    [1_500_000, true],
    [1_500_000, true],
    [0, false],
    [0, false],
  ]);
  // One person, large-scale half-destroyed, building: 937,500 yen a share against a 2,250,000-yen ceiling, so the third
  // share is cut to the 375,000 yen left.
  expect(paid({ damage: 'large_scale_half', plan: 'build_or_buy' })).toEqual([
    [937_500, true],
    [937_500, true],
    [375_000, true],
    [0, false],
  ]);

  const capped = evaluateEligibility({ ...sato, plan: 'build_or_buy' }, zone, greedy);

  expect(capped.capYen).toBe(2_250_000);
  expect(capped.grants[2]!.reason).toContain('2,250,000');
});

// Codec round trips of these builders live in xrpl/__tests__/transactions.test.ts.
const rlusd = (value: string) => ({
  currency: RLUSD_CURRENCY,
  issuer: RLUSD_TESTNET_ISSUER,
  value,
});

test('each fund locks its share in its own escrow, with the statutory ground in the memo and no resident ID', () => {
  const hh = findHousehold('hh-sato')!;
  const zone = findZone(hh.zoneId)!;
  const result = evaluateEligibility(hh, zone);

  expect(result.eligible).toBe(true);
  expect(result.grants.filter((g) => g.eligible)).toHaveLength(2);
  // SHA-256 of "JMA-2026-TOKYO-BAY-M71-D2:MYN-13107-7804-9102": the municipality can recompute it, nobody can invert it.
  expect(result.govIdHash).toBe('B594CCDC76D5AFC747BACEDD6C75222CD1585BC7776423370DD7C22249EA54DD');

  const credTx = buildEligibilityCredentialTx({
    eventCode: RELIEF_SCENARIO.eventCode,
    issuer: RELIEF_ISSUER,
    origin: 'https://old.example',
    result,
  });

  expect(credTx).toMatchObject({
    Account: RELIEF_ISSUER,
    // One per account per disaster: a second CredentialCreate of this type is tecDUPLICATE on the ledger.
    CredentialType: hexUtf8('ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2'),
    // The quake struck 2026-12-10 JST; the Support Act's last application window closes 37 months on, at the end of
    // 2030-01-09 JST (2030-01-09T15:00:00Z, Ripple time 947516400).
    Expiration: 947_516_400,
    Subject: hh.wallet,
    TransactionType: 'CredentialCreate',
    URI: hexUtf8(
      `https://old.example/did/${RELIEF_ISSUER}/credentials/ECO_RISAI_JMA-2026-TOKYO-BAY-M71-D2`,
    ),
  });

  // 2026-12-10T06:00:00Z is Ripple time 850197600; the donors' demo windows are 180 / 120 / 60 seconds.
  const escrows = buildDisbursementEscrows({
    now: new Date('2026-12-10T06:00:00Z'),
    person: '0123456789ABCDEF0123456789ABCDEF',
    result,
  });

  // The rule amounts (3,560.13 each) stay as computed; testnet locks 1/10000 of each. Each donor locks from its own
  // account, so an expired escrow can only return to that donor. The international pool owes this household nothing.
  expect(
    escrows.map(({ createTx }) => [createTx.Account, createTx.Amount, createTx.CancelAfter]),
  ).toEqual([
    [DONOR_LAYERS[0]!.wallet, rlusd('0.36'), 850_197_780],
    [DONOR_LAYERS[1]!.wallet, rlusd('0.36'), 850_197_720],
  ]);

  for (const grant of escrows) {
    expect(grant.createTx).toMatchObject({
      Destination: hh.wallet,
      TransactionType: 'EscrowCreate',
    });
    // The claim code handed to the household opens this escrow (PREIMAGE-SHA-256).
    expect(grant.createTx.Condition).toBe(
      `A0258020${bytesToHex(sha256(fromHex(grant.fulfillment.slice('A0228020'.length))))}810120`,
    );
    expect(readMemo(grant.createTx, 'relief', v.looseObject({}))).toEqual({
      act: 1,
      damage: 'destroyed',
      donor: grant.donorId,
      event: 'JMA-2026-TOKYO-BAY-M71-D2',
      person: '0123456789ABCDEF0123456789ABCDEF',
      plan: 'rent',
      use: expect.any(String),
      yen: 562_500,
      zone: 'sumida-kyojima',
    });
  }

  // Only the keyed commitment reaches the ledger: neither the resident ID nor its unkeyed hash, which anyone could
  // recompute from a guessed ID.
  const onLedger = JSON.stringify([credTx, ...escrows.map((grant) => grant.createTx)]);

  expect(onLedger).not.toContain(hh.mockGovId);
  expect(onLedger).not.toContain(hexUtf8(hh.mockGovId));
  expect(onLedger).not.toContain('B594CCDC76D5AFC7');
  expect(onLedger).not.toContain(hexUtf8('B594CCDC76D5AFC7'));
});

// An event the scenario gives no date counts from the issue day. Issued 2027-01-31 JST, its window would close on a
// 31 February 2030; the month has no such day, so it ends with February (midnight JST on 1 March).
test('an undated event’s eligibility counts 37 months from the issue day, and a missing day ends the month', () => {
  expect(eligibilityExpiry('JMA-OTHER', new Date('2027-01-31T03:00:00Z'))).toEqual(
    new Date('2030-02-28T15:00:00Z'),
  );
});

test('a grant too small to lock anything on testnet makes no escrow, and the other layers still do', () => {
  const hh = findHousehold('hh-sato')!;
  const result = evaluateEligibility(hh, findZone(hh.zoneId)!);
  const [first, ...rest] = result.grants;

  const escrows = buildDisbursementEscrows({
    now: new Date('2026-12-10T06:00:00Z'),
    result: { ...result, grants: [{ ...first!, amountRlusd: 0.05 }, ...rest] },
  });

  expect(escrows.map((grant) => grant.donorId)).toEqual(['metro']);
});

test('open escrows hold the reset back; claimed and returned ones do not', () => {
  expect(openEscrowCount([{ status: 'claimed' }, { status: 'reclaimed' }])).toBe(0);
  expect(openEscrowCount([{ status: 'claimed' }, { status: 'escrowed' }])).toBe(1);
  expect(openEscrowCount([{ status: 'expired_ready' }])).toBe(1);
});

const settlementFor = (status: EscrowGrantStatus) =>
  status === 'claimed' || status === 'reclaimed'
    ? { settleHash: 'D'.repeat(64), status }
    : { settleHash: null, status };

// A donor's word is its budget in the rule's RLUSD; testnet escrows lock a scaled-down amount, held or paid alike.
test("a donor's budget counts what its escrows hold and paid, scaled back, and not what came back", () => {
  const national = DONOR_LAYERS[0]!;

  const grant = (lockedRlusd: number, status: 'claimed' | 'escrowed' | 'reclaimed') => ({
    lockedRlusd,
    cancelAfterUnix: 0,
    condition: null,
    createHash: 'A'.repeat(64),
    createdAtUnix: 0,
    donorId: national.id,
    householdId: 'hh-sato',
    id: status,
    memo: null,
    owner: national.wallet,
    sequence: 1,
    ...settlementFor(status),
  });

  expect(
    budgetLeft([grant(10, 'escrowed'), grant(5, 'claimed'), grant(100, 'reclaimed')], national),
  ).toBe(national.budgetRlusd - 15 * TESTNET_RLUSD_SCALE);
});

test('budgetLeft counts a legacy tier memo at its 1/20 scale', () => {
  const national = DONOR_LAYERS[0]!;
  const base = {
    cancelAfterUnix: 0,
    condition: null,
    createHash: 'B'.repeat(64),
    createdAtUnix: 0,
    donorId: national.id,
    householdId: 'hh-sato',
    owner: national.wallet,
    sequence: 1,
    settleHash: 'D'.repeat(64),
    status: 'claimed' as const,
  };

  // Statutory grant created under 1/1000 scale (3.56 RLUSD) still deducts its recorded ¥562,500 (= 3,560.13 RLUSD).
  const statute = { ...base, lockedRlusd: 3.56, id: 's', memo: JSON.stringify({ yen: 562_500 }) };
  // Legacy tier grant created under 1/20 scale (22.45 RLUSD) deducts 22.45 * 20 = 449 RLUSD, not 224,500.
  const legacy = { ...base, lockedRlusd: 22.45, id: 'l', memo: JSON.stringify({ tier: 'A' }) };

  expect(ruleAmountRlusd(statute)).toBe(3560.13);
  expect(ruleAmountRlusd(legacy)).toBe(449);
  expect(budgetLeft([statute, legacy], national)).toBe(
    Math.round((national.budgetRlusd - 3560.13 - 449) * 100) / 100,
  );
});

// Each donor's escrow is scaled and rounded on its own, so the shown total is what the escrows really lock.
test.each([
  ['hh-sato', 0.72, [0.36, 0.36]],
  ['hh-tanaka', 0.94, [0.47, 0.47]],
])('the testnet amount shown for %s is the sum the escrows lock', (id, locked, perEscrow) => {
  const household = findHousehold(id)!;
  const result = evaluateEligibility(household, findZone(household.zoneId)!);
  const now = new Date('2026-01-01T00:00:00Z');

  expect(testnetLockTotal(result.grants)).toBe(locked);
  expect(buildDisbursementEscrows({ now, result }).map((escrow) => escrow.lockedRlusd)).toEqual(
    perEscrow,
  );
});

test('micro RLUSD arithmetic sums in bigint and floors sub-cent only at display', () => {
  expect(microToDisplayRlusd(12_349_999n)).toBe(12.34);
  expect(microToDisplayRlusd(-1n)).toBe(-0.01);
  expect(microToDisplayRlusd(-10_000n)).toBe(-0.01);

  const national = DONOR_LAYERS[0]!;
  // Two legacy-tier escrows of 0.00049 RLUSD each: 0.00049 * 20 = 0.0098 RLUSD (9,800 micro).
  // Each displays as 0 when floored to cents, while their micro sum (19,600 micro = 0.0196) displays as 0.01.
  const makeGrant = (id: string) => ({
    cancelAfterUnix: 0,
    condition: null,
    createHash: 'C'.repeat(64),
    createdAtUnix: 0,
    donorId: national.id,
    donorTitle: national.title,
    householdId: 'hh-sato',
    householdName: '',
    id,
    lockedRlusd: 0.00049,
    memo: JSON.stringify({ tier: 'A' }),
    owner: national.wallet,
    sequence: 1,
    settleHash: 'D'.repeat(64),
    status: 'claimed' as const,
    useRestriction: '',
    zoneName: '',
  });

  const first = makeGrant('g1');
  const second = makeGrant('g2');

  expect(ruleAmountMicro(first)).toBe(9800n);
  expect(ruleAmountRlusd(first)).toBe(0);
  expect(budgetLeftMicro([first, second], national)).toBe(
    BigInt(national.budgetRlusd) * 1_000_000n - 19_600n,
  );
  // Remaining budget (249,999.9804) floors sub-cent to 249,999.98.
  expect(budgetLeft([first, second], national)).toBe(national.budgetRlusd - 0.02);
  expect(summarizeDonorFlows([first, second], [national])[0]).toMatchObject({
    claimedRlusd: 0.01,
    remainingRlusd: national.budgetRlusd - 0.02,
  });
});

const makeDonorGrant = (
  id: string,
  donor: (typeof DONOR_LAYERS)[number],
  status: EscrowGrantStatus,
  yen: number,
) => ({
  cancelAfterUnix: 0,
  condition: null,
  createHash: id.padEnd(64, '0'),
  createdAtUnix: 0,
  donorId: donor.id,
  donorTitle: donor.title,
  householdId: 'hh-sato',
  householdName: '',
  id,
  lockedRlusd: 0.36,
  memo: JSON.stringify({ yen }),
  owner: donor.wallet,
  sequence: 1,
  ...settlementFor(status),
  useRestriction: donor.useRestriction,
  zoneName: '',
});

// 158 yen to the RLUSD: an open or expired-ready grant counts as escrowed, and only what came back leaves the budget.
test('per-donor flows sum the ledger grants by state and take the escrowed and claimed amounts from the budget', () => {
  const [national, metro, global] = DONOR_LAYERS;
  const grants = [
    makeDonorGrant('N1', national!, 'escrowed', 562_500),
    makeDonorGrant('N2', national!, 'expired_ready', 250_000),
    makeDonorGrant('N3', national!, 'claimed', 750_000),
    makeDonorGrant('N4', national!, 'reclaimed', 562_500),
    makeDonorGrant('M1', metro!, 'claimed', 562_500),
    makeDonorGrant('M2', metro!, 'reclaimed', 250_000),
    makeDonorGrant('G1', global!, 'escrowed', 300_000),
  ];

  expect(summarizeDonorFlows(grants, DONOR_LAYERS)).toMatchObject([
    {
      claimedRlusd: 4746.84,
      donorId: 'national',
      escrowedRlusd: 5142.41,
      reclaimedRlusd: 3560.13,
      remainingRlusd: 240_110.75,
    },
    {
      claimedRlusd: 3560.13,
      donorId: 'metro',
      escrowedRlusd: 0,
      reclaimedRlusd: 1582.28,
      remainingRlusd: 116_439.87,
    },
    {
      claimedRlusd: 0,
      donorId: 'global',
      escrowedRlusd: 1898.73,
      reclaimedRlusd: 0,
      remainingRlusd: 78_101.27,
    },
  ]);
});
