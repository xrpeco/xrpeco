// The rules /relief pays by, taken from the statutes rather than made up here. Text read on e-Gov (revisions in force
// from 2026-11-02):
// - 災害救助法施行令 (law ID 322CO0000000225) 第1条第1項第1号・第2号・第2項, 別表第一〜第三: when the Disaster Relief
//   Act applies to a municipality.
// - 被災者生活再建支援法施行令 (law ID 410CO0000000361) 第1条第1号〜第3号: the disasters the Support Act covers.
// - 被災者生活再建支援法 (law ID 410AC0100000066) 第2条第2号・第3条: how much a household's head receives; 第18条: the
//   state pays half.
// Population is the census figure (地方自治法 第254条).

type Table = ReadonlyArray<readonly [below: number, households: number]>;

const lookup = (table: Table, population: number) =>
  table.find(([below]) => population < below)?.[1] ?? table.at(-1)![1];

// 別表第一: lost homes a municipality of this size needs on its own (第1号).
const TABLE_1: Table = [
  [5000, 30],
  [15_000, 40],
  [30_000, 50],
  [50_000, 60],
  [100_000, 80],
  [300_000, 100],
  [Number.POSITIVE_INFINITY, 150],
];

// 別表第二: lost homes across the prefecture for 第2号.
const TABLE_2: Table = [
  [1_000_000, 1000],
  [2_000_000, 1500],
  [3_000_000, 2000],
  [Number.POSITIVE_INFINITY, 2500],
];

// 別表第三: lost homes the municipality needs under 第2号, once the prefecture reaches 別表第二.
const TABLE_3: Table = [
  [5000, 15],
  [15_000, 20],
  [30_000, 25],
  [50_000, 30],
  [100_000, 40],
  [300_000, 50],
  [Number.POSITIVE_INFINITY, 75],
];

export const lostHomesThreshold = (population: number) => lookup(TABLE_1, population);

/** 別表第二: lost homes the prefecture needs for 第2号. */
export const prefectureThreshold = (population: number) => lookup(TABLE_2, population);

/** 別表第三: lost homes the municipality needs under 第2号. */
export const wideAreaThreshold = (population: number) => lookup(TABLE_3, population);

/** The municipality's tally of damaged homes, in households. */
export type HomeDamageTally = {
  /** 住家が滅失 (全壊・全焼・流失). */
  lost: number;
  /** 半壊・半焼する等著しく損傷: two count as one lost home (第1条第2項). */
  halfDestroyed: number;
  /** 床上浸水・土砂の堆積等で一時的に住めない: three count as one lost home (第1条第2項). */
  uninhabitable: number;
};

/** Lost homes as 第1条第2項 counts them. */
export const lostHomesEquivalent = ({ halfDestroyed, lost, uninhabitable }: HomeDamageTally) =>
  lost + halfDestroyed / 2 + uninhabitable / 3;

export type Municipality = { population: number; tally: HomeDamageTally };

export type Prefecture = { municipalities: ReadonlyArray<Municipality>; population: number };

/**
 * Which ground of 災害救助法施行令 第1条第1項 the municipality meets: 第1号 (its own lost homes against 別表第一) or 第2号
 * (the prefecture against 別表第二 and the municipality against 別表第三); null when neither. 第3号・第4号 (counted in
 * the many thousands, or danger to life before any count) are decided by the prefecture and not computed here.
 */
export type ReliefActGround = 1 | 2 | null;

export const reliefActGround = (
  municipality: Municipality,
  prefecture: Prefecture,
): ReliefActGround => {
  const own = lostHomesEquivalent(municipality.tally);

  if (own >= lookup(TABLE_1, municipality.population)) {
    return 1;
  }

  const wide = prefecture.municipalities.reduce(
    (sum, item) => sum + lostHomesEquivalent(item.tally),
    0,
  );

  return wide >= lookup(TABLE_2, prefecture.population) &&
    own >= lookup(TABLE_3, municipality.population)
    ? 2
    : null;
};

/**
 * Which ground of 被災者生活再建支援法施行令 第1条 makes the Support Act cover the municipality: 第1号 (災害救助法施行令
 * 第1条第1項第1号・第2号 met there), 第2号 (ten or more homes destroyed there) or 第3号 (a hundred or more destroyed in
 * the prefecture); null when none. The prefecture's count is the municipalities given, so it can only understate.
 * ponytail: 第4号〜第6号 (small neighbouring municipalities with five or more destroyed) need adjacency data; not modelled.
 */
export type SupportActGround = 1 | 2 | 3 | null;

export const supportActGround = (
  municipality: Municipality,
  prefecture: Prefecture,
): SupportActGround =>
  reliefActGround(municipality, prefecture) !== null
    ? 1
    : municipality.tally.lost >= 10
      ? 2
      : prefecture.municipalities.reduce((sum, item) => sum + item.tally.lost, 0) >= 100
        ? 3
        : null;

/**
 * A household's damage as its disaster certificate (罹災証明) states it. Only the first five are 被災世帯 under 第2条第2号
 * (イ 全壊, ロ 解体, ハ 長期避難, ニ 大規模半壊, ホ 中規模半壊); the rest receive nothing under this Act.
 */
export const HOME_DAMAGE = [
  'destroyed',
  'demolished',
  'long_term_evacuation',
  'large_scale_half',
  'medium_scale_half',
  'half',
  'semi_half',
  'partial',
] as const;

export type HomeDamage = (typeof HOME_DAMAGE)[number];

/** The classes 第2条第2号 makes 被災世帯 (イ〜ホ): the only ones the Support Act pays. */
export const SUPPORT_ACT_DAMAGE: ReadonlyArray<HomeDamage> = HOME_DAMAGE.slice(0, 5);

/** How the household rebuilds (第3条第2項各号): build or buy, repair, or rent (not public housing). */
export const REBUILD_PLANS = ['build_or_buy', 'repair', 'rent', 'undecided'] as const;

export type RebuildPlan = (typeof REBUILD_PLANS)[number];

const MAN = 10_000;

const BASIC: Partial<Record<HomeDamage, number>> = {
  demolished: 100 * MAN,
  destroyed: 100 * MAN,
  large_scale_half: 50 * MAN,
  long_term_evacuation: 100 * MAN,
};

// 第3条第2項各号 (イ〜ニ) and 第5項各号 (ホ, which has no basic part).
const ADDED: Record<Exclude<RebuildPlan, 'undecided'>, number> = {
  build_or_buy: 200 * MAN,
  rent: 50 * MAN,
  repair: 100 * MAN,
};

const MEDIUM: Record<Exclude<RebuildPlan, 'undecided'>, number> = {
  build_or_buy: 100 * MAN,
  rent: 25 * MAN,
  repair: 50 * MAN,
};

/**
 * The most 第3条 pays one household: the 1,000,000-yen basic part plus the highest added part, 2,000,000 yen (第2項第1号,
 * 第3項), which is also the ceiling 第4項 sets; three quarters, 2,250,000 yen, for one person (第7項).
 * https://laws.e-gov.go.jp/law/410AC0100000066 (第3条). The engine holds everything one evaluation pays a household,
 * across every donor, under it (src/relief/engine.ts evaluateEligibility).
 */
export const HOUSEHOLD_CAP_YEN = 300 * MAN;

export const householdCapYen = (onePerson: boolean) =>
  onePerson ? (HOUSEHOLD_CAP_YEN * 3) / 4 : HOUSEHOLD_CAP_YEN;

/**
 * Support for one household in yen (第3条). A one-person household gets three quarters of every figure (第7項). Where a
 * household plans more than one way, the Act pays the highest (第3項・第6項), so a plan here is that one.
 * ponytail: 第4項's own amount (set by cabinet order within 3,000,000 yen for the long-term evacuation households it
 * names) is not modelled; HOUSEHOLD_CAP_YEN still bounds it.
 */
export const supportYen = (damage: HomeDamage, plan: RebuildPlan, onePerson: boolean) => {
  const basic = BASIC[damage];
  const added =
    plan === 'undecided'
      ? 0
      : basic !== undefined
        ? ADDED[plan]
        : damage === 'medium_scale_half'
          ? MEDIUM[plan]
          : 0;
  const total = (basic ?? 0) + added;

  return onePerson ? (total * 3) / 4 : total;
};

/** 第18条: the state's share of a support payment; the prefectures' fund pays the rest. */
export const stateShare = (yen: number) => yen / 2;
