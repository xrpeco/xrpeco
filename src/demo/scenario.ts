import { fbs } from 'fbtee';
// Sets up fbtee, so the `fbs` text below also works in API routes, crons and tests, not only in pages.
import '../lib/localeSetup.ts';
import { SUPPORT_ACT_DAMAGE, type HomeDamage, type Prefecture } from '../relief/law.ts';
import type { DisasterZone, DonorLayer, Household } from '../relief/types.ts';
import { RLUSD_TESTNET_ISSUER } from '../xrpl/escrow.ts';

export const RELIEF_SCENARIO = {
  get epicenter() {
    return fbs(
      'Northern Tokyo Bay (28 km deep; Tokyo Disaster Prevention Council scenario)',
      'Relief demo scenario: earthquake epicenter and depth',
    );
  },
  eventCode: 'JMA-2026-TOKYO-BAY-M71-D2',
  magnitude: 'M7.1',
  get maxIntensity() {
    return fbs('JMA intensity 6 Upper', 'Relief demo scenario: maximum JMA seismic intensity');
  },
  occurredAt: '2026-12-10T05:42:00+09:00',
  rlusdIssuer: RLUSD_TESTNET_ISSUER,
  get title() {
    return fbs(
      'Tokyo inland earthquake: immediate disaster relief program (JIS X 0402 compliant)',
      'Relief demo scenario: program title',
    );
  },
} as const;

/**
 * A synthetic aftershock. A household hit by it gets its own ECO_RISAI_<event> from the same issuer; a household holding
 * that and the main disaster's credential gets the repeat-disaster top-up (src/relief/engine.ts evaluateTopUp).
 */
export const AFTERSHOCK_SCENARIO = {
  eventCode: 'JMA-2026-TOKYO-BAY-M64-AFTERSHOCK',
  get title() {
    return fbs(
      'Synthetic aftershock of the Tokyo Bay quake (second event for repeat-disaster top-ups)',
      'Relief demo scenario: aftershock title',
    );
  },
} as const;

// Every relief account below is derived from RELIEF_DEMO_SEED (src/demo/keys.ts, tools/demo/relief-accounts.ts).
/** Mock municipality that issues the ECO_RISAI eligibility credential. */
export const RELIEF_ISSUER = 'rHdpvXnCaV2Wx55uLfBWJfscLQVnvoE7fu';

/** Sends EscrowCancel a minute after expiry (KEEPER_GRACE_SECONDS); a visitor may send it sooner. Pays only the fee. */
export const RELIEF_KEEPER = 'rBT4o2fo6dhe3c2gYPvUrzvkzyH2VzbF9v';

/** Holds the municipality's ECO_DAIRI credential, so the ledger lets it claim for older households. */
export const RELIEF_PROXY = 'rpqCYAdcRSQh94bA5oRfzfQLtFPqjxeqnv';

/**
 * Testnet escrows lock the rule amount ÷ this: tryrlusd.com hands out 100 RLUSD a claim, and one household's statutory
 * amount comes to thousands. The rules engine and every displayed rule amount stay unscaled.
 */
export const TESTNET_RLUSD_SCALE = 10_000;

// Each area is shown by the ward it lies in: the statutes count homes per municipality, so the ward's tally decides.
// Populations are the 令和2年国勢調査 figures. The tallies are synthetic, as a ward would report them after this scenario's
// quake; src/relief/law.ts reads which statute applies from them.
export const DISASTER_ZONES: ReadonlyArray<DisasterZone> = [
  {
    code: '13107',
    id: 'sumida-kyojima',
    jmaIntensity: '6強',
    lat: 35.7135,
    lng: 139.8195,
    get name() {
      return fbs('Sumida: Kyojima and Oshiage area', 'Relief demo zone name: Sumida Kyojima');
    },
    population: 272_085,
    tally: { halfDestroyed: 300, lost: 420, uninhabitable: 90 },
  },
  {
    code: '13108',
    id: 'koto-toyosu',
    jmaIntensity: '6弱',
    lat: 35.6549,
    lng: 139.7962,
    get name() {
      return fbs('Koto: Toyosu and Shinonome area', 'Relief demo zone name: Koto Toyosu');
    },
    population: 524_310,
    tally: { halfDestroyed: 40, lost: 60, uninhabitable: 30 },
  },
  {
    code: '13106',
    id: 'taito-asakusa',
    jmaIntensity: '6弱',
    lat: 35.7148,
    lng: 139.7967,
    get name() {
      return fbs('Taito: Asakusa and Senzoku area', 'Relief demo zone name: Taito Asakusa');
    },
    population: 211_444,
    tally: { halfDestroyed: 60, lost: 110, uninhabitable: 30 },
  },
  {
    code: '13123',
    id: 'edogawa-hirai',
    jmaIntensity: '5強',
    lat: 35.7064,
    lng: 139.8427,
    get name() {
      return fbs('Edogawa: Hirai and Koiwa area', 'Relief demo zone name: Edogawa Hirai');
    },
    population: 697_932,
    tally: { halfDestroyed: 40, lost: 12, uninhabitable: 60 },
  },
  {
    code: '13101',
    id: 'chiyoda-marunouchi',
    jmaIntensity: '5弱',
    lat: 35.6812,
    lng: 139.7671,
    get name() {
      return fbs(
        'Chiyoda: Marunouchi and Otemachi area',
        'Relief demo zone name: Chiyoda Marunouchi',
      );
    },
    population: 66_680,
    tally: { halfDestroyed: 2, lost: 0, uninhabitable: 0 },
  },
];

/**
 * Tokyo as 別表第二 and 支援法施行令 第1条第3号 count it: the five wards above plus the synthetic tally of every other
 * municipality in the prefecture. Population: 令和2年国勢調査.
 */
export const TOKYO: Prefecture = {
  municipalities: [
    ...DISASTER_ZONES,
    { population: 12_275_143, tally: { halfDestroyed: 1400, lost: 1500, uninhabitable: 300 } },
  ],
  population: 14_047_594,
};

/**
 * 1 RLUSD is pegged to 1 US dollar. Yen amounts turn into RLUSD at the reporting-ordinance rate (報告省令レート) the
 * Minister of Finance sets for the scenario's month and the Bank of Japan publishes (令和8年12月分: 158 JPY = 1 USD,
 * https://www.boj.or.jp/about/services/tame/tame_rate/syorei/hou2612.htm).
 */
export const YEN_PER_RLUSD = 158;

/**
 * The international pool's published criteria for non-statutory aid (法定外支援), not taken from any statute: the two damage classes just
 * below the Support Act's (半壊, 準半壊), in yen per household.
 */
export const NON_STATUTORY_YEN: Partial<Record<HomeDamage, number>> = {
  half: 300_000,
  semi_half: 100_000,
};

/**
 * The international pool's published sizing by the ward's AI severity tier (src/relief/oracle.ts severityTier), in
 * percent of NON_STATUTORY_YEN for tier 0 to 3, and the most it pays one household. Tier 0, and a ward with no AI
 * assessment, pays the flat amount: the AI can raise this one non-statutory grant, never cut it, and the statute layers
 * never read it. Part of TIERED_RULE (src/relief/engine.ts): changing these is a new rule version.
 */
export const TIER_PERCENT = [100, 125, 150, 200] as const;

export const TIER_CAP_YEN = 500_000;

/**
 * The international pool's published repeat-disaster top-up, non-statutory like NON_STATUTORY_YEN: a flat amount, in
 * yen, for a household that qualifies for the disaster and holds both its credential and the aftershock's.
 */
export const REPEAT_TOPUP_YEN = 100_000;

export const DONOR_LAYERS: ReadonlyArray<DonorLayer> = [
  {
    budgetRlusd: 250_000,
    conditions: { area: 'support_act', damage: SUPPORT_ACT_DAMAGE },
    defaultTermSeconds: 30 * 24 * 60 * 60,
    demoTermSeconds: 180,
    get description() {
      return fbs(
        'Pays the state’s half (Article 18) of the amount the Act on Support for Livelihood Recovery of Disaster Victims sets for each household (Article 3), in every ward the Act covers.',
        'Relief demo donor description: national fund',
      );
    },
    id: 'national',
    rule: 'state_half',
    get roleLabel() {
      return fbs('National public fund', 'Relief demo donor role label: national fund');
    },
    get title() {
      return fbs(
        'Government of Japan (the state’s share under the Support Act)',
        'Relief demo donor name: national fund',
      );
    },
    get useRestriction() {
      return fbs(
        'Rebuilding the household’s life (the Act places no restriction on use)',
        'Relief demo donor use restriction: national fund',
      );
    },
    wallet: 'rGHebFDqAvXx869LjeJuzAdjkyt2MDn6C',
  },
  {
    budgetRlusd: 120_000,
    conditions: { area: 'support_act', damage: SUPPORT_ACT_DAMAGE },
    defaultTermSeconds: 14 * 24 * 60 * 60,
    demoTermSeconds: 120,
    get description() {
      return fbs(
        'Pays the other half of the same amount from the fund the prefectures hold together, so the household receives the full statutory amount.',
        'Relief demo donor description: the prefectures’ mutual support fund',
      );
    },
    // Not renamed although the fund covers every prefecture: the id is written into ledger memos and derives this donor's
    // key (src/demo/keys.ts reliefSeed), so a new id would move the funded testnet account.
    id: 'metro',
    rule: 'fund_half',
    get roleLabel() {
      return fbs(
        'Prefectures’ mutual fund',
        'Relief demo donor role label: the prefectures’ mutual support fund',
      );
    },
    get title() {
      return fbs(
        'Disaster victims’ livelihood recovery support fund (all prefectures)',
        'Relief demo donor name: the prefectures’ mutual support fund',
      );
    },
    get useRestriction() {
      return fbs(
        'Rebuilding the household’s life (the Act places no restriction on use)',
        'Relief demo donor use restriction: the prefectures’ mutual support fund',
      );
    },
    wallet: 'rwAnxStXFfGkbKGXvC1nRwVcEbi2bPcFEA',
  },
  {
    budgetRlusd: 80_000,
    // The pool's own published area and classes: wards where the Disaster Relief Act applies, and the two classes just
    // below the Support Act's (NON_STATUTORY_YEN).
    conditions: { area: 'relief_act', damage: ['half', 'semi_half'] },
    defaultTermSeconds: 7 * 24 * 60 * 60,
    demoTermSeconds: 60,
    get description() {
      return fbs(
        'Aid the law does not cover, under this donor’s published criteria: in a ward the Disaster Relief Act applies to, a household certified half-destroyed (300,000 yen) or semi-half-destroyed (100,000 yen), which the Support Act leaves out. The ward’s AI severity tier raises it to 125%, 150% or 200% at tiers 1 to 3, at most 500,000 yen per household.',
        'Relief demo donor description: international humanitarian pool',
      );
    },
    id: 'global',
    rule: 'non_statutory',
    get roleLabel() {
      return fbs(
        'International aid organization',
        'Relief demo donor role label: international pool',
      );
    },
    get title() {
      return fbs('International relief fund (mock)', 'Relief demo donor name: international pool');
    },
    get useRestriction() {
      return fbs(
        'Emergency supplies, multilingual and proxy support, medical care',
        'Relief demo donor use restriction: international pool',
      );
    },
    wallet: 'rJfXExNoSFRzmXjmrvoCNhwmCScaJrW5db',
  },
];

export const MOCK_HOUSEHOLDS: ReadonlyArray<Household> = [
  {
    age: 78,
    damage: 'destroyed',
    get demoRole() {
      return fbs(
        'Ward where the Disaster Relief Act applies. Older person living alone whose home was destroyed and who will rent (three quarters for one person; can claim through a proxy even without signal)',
        'Relief demo household A: what this persona demonstrates',
      );
    },
    elderlyOrLowSignal: true,
    householdSize: 1,
    id: 'hh-sato',
    mockGovId: 'MYN-13107-7804-9102',
    get name() {
      return fbs('Sumida household model A (78, living alone)', 'Relief demo household A: name');
    },
    plan: 'rent',
    wallet: 'rBaVenUCJRT4TDY3usxirgWWyrJsDd3ebF',
    zoneId: 'sumida-kyojima',
  },
  {
    age: 34,
    damage: 'large_scale_half',
    get demoRole() {
      return fbs(
        'Large-scale half-destroyed home, to be repaired; household of 4 (the full statutory amount, half from each fund)',
        'Relief demo household B: what this persona demonstrates',
      );
    },
    elderlyOrLowSignal: false,
    householdSize: 4,
    id: 'hh-tanaka',
    mockGovId: 'MYN-13108-3411-2841',
    get name() {
      return fbs('Koto household model B (34, household of 4)', 'Relief demo household B: name');
    },
    plan: 'repair',
    wallet: 'rHs8ETgx25uNxXxbYH3uhPifQ8VoaxZ8nk',
    zoneId: 'koto-toyosu',
  },
  {
    age: 29,
    damage: 'half',
    get demoRole() {
      return fbs(
        'Half-destroyed home, which the Act does not cover; household of 2 foreign residents (only the international relief fund pays, under its own published criteria)',
        'Relief demo household C: what this persona demonstrates',
      );
    },
    elderlyOrLowSignal: false,
    householdSize: 2,
    id: 'hh-nguyen',
    mockGovId: 'RES-13106-2905-6619',
    get name() {
      return fbs('Taito household model C (29, household of 2)', 'Relief demo household C: name');
    },
    plan: 'undecided',
    wallet: 'r4jtd6RDf64g5qqLrZdb3ucSzFhGLodbRE',
    zoneId: 'taito-asakusa',
  },
  {
    age: 52,
    damage: 'medium_scale_half',
    get demoRole() {
      return fbs(
        'Ward covered by the Support Act only (10 or more homes destroyed there). Medium-scale half-destroyed home, to be repaired (left unclaimed: after the deadline an EscrowCancel, sent by the keeper or by anyone, returns the money to the donors)',
        'Relief demo household D: what this persona demonstrates',
      );
    },
    elderlyOrLowSignal: false,
    householdSize: 2,
    id: 'hh-suzuki',
    mockGovId: 'MYN-13123-5209-4430',
    get name() {
      return fbs('Edogawa household model D (52, household of 2)', 'Relief demo household D: name');
    },
    plan: 'repair',
    wallet: 'rU5LQeJRN3XUXcVXEsKSrKZDc6nVFYvBmT',
    zoneId: 'edogawa-hirai',
  },
  {
    age: 41,
    damage: 'partial',
    get demoRole() {
      return fbs(
        'Partly damaged home: neither a statute nor any donor’s criteria pays (ineligible example)',
        'Relief demo household E: what this persona demonstrates',
      );
    },
    elderlyOrLowSignal: false,
    householdSize: 2,
    id: 'hh-takahashi',
    mockGovId: 'MYN-13101-4103-1188',
    get name() {
      return fbs(
        'Chiyoda household model E (41, ineligible example)',
        'Relief demo household E: name',
      );
    },
    plan: 'undecided',
    wallet: 'rUg9vdY9dyFPoR55pze8VqodzPwBStiWUs',
    zoneId: 'chiyoda-marunouchi',
  },
];

/**
 * The resident register as the app receives it: only `hashGovId` commitments (SHA-256 of event code and resident
 * ID), never the IDs. A claimant whose hash is not here is not a resident of an affected ward.
 */
export const RESIDENT_REGISTER: ReadonlySet<string> = new Set([
  'B594CCDC76D5AFC747BACEDD6C75222CD1585BC7776423370DD7C22249EA54DD',
  '96904BE39995F3FFB552E1321645AF489134BFED99B38F09B3C1E7CB5E810F13',
  '11817115E6F2B8D19C1F691FD05451F91060B9C9BFBAE3E953ADF82C755FA3DB',
  '3390815C7FC57FBF231B9B2B2FC3027C3372D3FFC4F64D903A3887C3F5032D9B',
  '4DEEA4C343BDD8374B6BC721D0B7F0AB0F8305DAF0CEBBE7EB205D8437714AE9',
]);
