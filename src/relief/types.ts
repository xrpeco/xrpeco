import { fbs } from 'fbtee';
// Sets up fbtee, so the `fbs` text below also works in API routes, crons and tests, not only in pages.
import '../lib/localeSetup.ts';
import type { HomeDamage, HomeDamageTally, RebuildPlan } from './law.ts';

export type DisasterZone = {
  /** The ward's local government code (JIS X 0402); the statutes count homes per municipality. */
  code: string;
  id: string;
  /** JMA seismic intensity in the area. Shown only: no rule below pays by it. */
  jmaIntensity: '6強' | '6弱' | '5強' | '5弱';
  lat: number;
  lng: number;
  name: string;
  /** The ward's census population (令和2年国勢調査), which picks its row in 別表第一・第三 (src/relief/law.ts). */
  population: number;
  /** The ward's count of damaged homes as the municipality reports it. */
  tally: HomeDamageTally;
};

// The intensity stays a Japanese key (the scenario's quake data uses it); this is its label in the page language.
export const intensityLabel = (intensity: DisasterZone['jmaIntensity']) =>
  intensity === '6強'
    ? fbs('6 Upper', 'JMA seismic intensity 6 upper (6強)')
    : intensity === '6弱'
      ? fbs('6 Lower', 'JMA seismic intensity 6 lower (6弱)')
      : intensity === '5強'
        ? fbs('5 Upper', 'JMA seismic intensity 5 upper (5強)')
        : fbs('5 Lower', 'JMA seismic intensity 5 lower (5弱)');

/** The post `area` (2-decimal lat,lng) a geolocated report in this zone carries. */
export const zoneArea = (zone: Pick<DisasterZone, 'lat' | 'lng'>) =>
  `${zone.lat.toFixed(2)},${zone.lng.toFixed(2)}`;

/**
 * Which share a donor pays: the state's half of the Support Act amount (第18条), the prefectures' fund's other half,
 * or the donor's published criteria for non-statutory aid (法定外支援) to households the Act leaves out.
 */
type DonorRule = 'state_half' | 'fund_half' | 'non_statutory';

export type DonorLayer = {
  budgetRlusd: number;
  /**
   * The donor's published conditions. This app applies the area and the classes (src/relief/engine.ts donorShare);
   * the spending window is the escrow's CancelAfter (`defaultTermSeconds`, `demoTermSeconds`), which the ledger
   * enforces; `useRestriction` is only recorded in the memo.
   */
  conditions: {
    /** The wards it pays in: every ward the Support Act covers, or only those the Disaster Relief Act applies to. */
    area: 'support_act' | 'relief_act';
    /** The disaster-certificate classes it pays. */
    damage: ReadonlyArray<HomeDamage>;
  };
  /** Production escrow expiry, in seconds. */
  defaultTermSeconds: number;
  /** The scenario's short escrow expiry, in seconds. */
  demoTermSeconds: number;
  description: string;
  id: 'national' | 'metro' | 'global';
  roleLabel: string;
  rule: DonorRule;
  title: string;
  /** Recorded in the escrow memo. */
  useRestriction: string;
  wallet: string;
};

export type Household = {
  age: number;
  /** The damage class on the household's disaster certificate (罹災証明書), which the municipality issues. */
  damage: HomeDamage;
  demoRole: string;
  /** Whether the resident needs proxy / offline claiming. */
  elderlyOrLowSignal: boolean;
  /** Number of members in the household; a household of one receives three quarters (支援法 第3条第7項). */
  householdSize: number;
  id: string;
  /** Masked municipal resident ID (hashed before any ledger touch). */
  mockGovId: string;
  name: string;
  /** How the household says it will rebuild (支援法 第3条第2項各号). */
  plan: RebuildPlan;
  wallet: string;
  zoneId: string;
};
