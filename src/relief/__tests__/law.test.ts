import { expect, test } from 'vite-plus/test';
import {
  HOME_DAMAGE,
  householdCapYen,
  lostHomesEquivalent,
  lostHomesThreshold,
  REBUILD_PLANS,
  reliefActGround,
  stateShare,
  supportActGround,
  supportYen,
} from '../law.ts';

// 別表第一 of the 災害救助法施行令, at the bracket edges and for the scenario's wards (令和2年国勢調査).
test('the lost-homes threshold follows the population brackets of 別表第一', () => {
  expect(lostHomesThreshold(4999)).toBe(30);
  expect(lostHomesThreshold(5000)).toBe(40);
  expect(lostHomesThreshold(99_999)).toBe(80);
  expect(lostHomesThreshold(66_680)).toBe(80); // 千代田区
  expect(lostHomesThreshold(272_085)).toBe(100); // 墨田区
  expect(lostHomesThreshold(300_000)).toBe(150);
  expect(lostHomesThreshold(697_932)).toBe(150); // 江戸川区
});

// 第1条第2項: two half-destroyed homes, or three uninhabitable ones, count as one lost home.
test('half-destroyed and flooded homes count as fractions of a lost home', () => {
  expect(lostHomesEquivalent({ halfDestroyed: 30, lost: 60, uninhabitable: 30 })).toBe(85);
});

const TOKYO = 14_047_594; // 令和2年国勢調査
const ward = (population: number, lost: number, halfDestroyed = 0, uninhabitable = 0) => ({
  population,
  tally: { halfDestroyed, lost, uninhabitable },
});

test('the Disaster Relief Act applies on a ward’s own count (第1号) or a prefecture-wide one (第2号)', () => {
  const chiyoda = ward(66_680, 60, 30, 30); // 85 lost-home equivalents against 80
  const taito = ward(211_444, 60, 30, 30); // the same 85 against 100
  const small = { municipalities: [chiyoda, taito], population: TOKYO };

  expect(reliefActGround(chiyoda, small)).toBe(1);
  expect(reliefActGround(taito, small)).toBe(null);
  // 2,500 across Tokyo (別表第二) and 50 in a ward of 100,000-300,000 (別表第三).
  const wide = { municipalities: [taito, ward(9_000_000, 2500)], population: TOKYO };

  expect(reliefActGround(taito, wide)).toBe(2);
  expect(reliefActGround(ward(211_444, 49), wide)).toBe(null);
});

test('the Support Act covers a ward through the Relief Act, ten destroyed homes, or a hundred in the prefecture', () => {
  const tokyo = (municipalities: ReadonlyArray<ReturnType<typeof ward>>) => ({
    municipalities,
    population: TOKYO,
  });
  const ten = ward(697_932, 10);
  const nine = ward(697_932, 9);

  expect(supportActGround(ward(66_680, 80), tokyo([]))).toBe(1);
  expect(supportActGround(ten, tokyo([ten]))).toBe(2);
  expect(supportActGround(nine, tokyo([nine]))).toBe(null);
  expect(supportActGround(nine, tokyo([nine, ward(500_000, 91)]))).toBe(3);
});

// 被災者生活再建支援法 第3条, amounts in yen as the Act states them.
test('support follows the damage and the way the household rebuilds', () => {
  expect(supportYen('destroyed', 'build_or_buy', false)).toBe(3_000_000);
  expect(supportYen('demolished', 'repair', false)).toBe(2_000_000);
  expect(supportYen('long_term_evacuation', 'rent', false)).toBe(1_500_000);
  expect(supportYen('large_scale_half', 'repair', false)).toBe(1_500_000);
  expect(supportYen('large_scale_half', 'undecided', false)).toBe(500_000);
  // ホ has no basic part: only the rebuilding part, at its own lower rates (第5項).
  expect(supportYen('medium_scale_half', 'build_or_buy', false)).toBe(1_000_000);
  expect(supportYen('medium_scale_half', 'rent', false)).toBe(250_000);
  expect(supportYen('medium_scale_half', 'undecided', false)).toBe(0);
  // 半壊 and below are not 被災世帯 under 第2条第2号.
  expect(supportYen('half', 'build_or_buy', false)).toBe(0);
  expect(supportYen('semi_half', 'repair', false)).toBe(0);
});

// 第7項 restates every figure for one-person households: 75万円, 37万5千円, 150万円, 18万7千5百円.
test('a one-person household receives three quarters', () => {
  expect(supportYen('destroyed', 'undecided', true)).toBe(750_000);
  expect(supportYen('large_scale_half', 'undecided', true)).toBe(375_000);
  expect(supportYen('destroyed', 'build_or_buy', true)).toBe(2_250_000);
  expect(supportYen('medium_scale_half', 'rent', true)).toBe(187_500);
});

test('the state pays half of each payment (第18条)', () => {
  expect(stateShare(3_000_000)).toBe(1_500_000);
});

// 第3条第2項・第3項: 1,000,000 yen plus the highest added part (2,000,000 yen) is the most the Act pays; 第7項 makes it
// 2,250,000 yen for one person.
test('the household ceiling is the Act’s highest amount, and no class or plan goes past it', () => {
  expect([householdCapYen(false), householdCapYen(true)]).toEqual([3_000_000, 2_250_000]);

  for (const onePerson of [false, true]) {
    const amounts = HOME_DAMAGE.flatMap((damage) =>
      REBUILD_PLANS.map((plan) => supportYen(damage, plan, onePerson)),
    );

    expect(Math.max(...amounts)).toBe(householdCapYen(onePerson));
  }
});
