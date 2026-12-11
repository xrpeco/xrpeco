import { fbs } from 'fbtee';
import * as v from 'valibot';
import type { TxJson } from 'xrp-dev/codec';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import {
  DISASTER_ZONES,
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  NON_STATUTORY_YEN,
  RESIDENT_REGISTER,
  TESTNET_RLUSD_SCALE,
  TOKYO,
  RELIEF_SCENARIO,
  TIER_CAP_YEN,
  TIER_PERCENT,
  YEN_PER_RLUSD,
  REPEAT_TOPUP_YEN,
} from '../demo/scenario.ts';
import { conditionOf, newCondition } from '../xrpl/condition.ts';
import { credentialCreateTx, credentialDocumentUri, risaiType } from '../xrpl/credential.ts';
import {
  escrowCancelTx,
  escrowCreateTx,
  escrowFinishTx,
  rlusdAmount,
  type Escrow,
} from '../xrpl/escrow.ts';
import { utf8 } from '../xrpl/hex.ts';
import { memo } from '../xrpl/meaning.ts';
import { RIPPLE_EPOCH, rippleTime } from '../xrpl/rippleTime.ts';
import { formatMicro, toMicro } from '../xrpl/rlusd.ts';
import {
  householdCapYen,
  reliefActGround,
  stateShare,
  supportActGround,
  supportYen,
  type HomeDamage,
  type RebuildPlan,
  type ReliefActGround,
  type SupportActGround,
} from './law.ts';
import type { SeverityTier } from './oracle.ts';
import type { DisasterZone, DonorLayer, Household } from './types.ts';

/**
 * The rule version an international grant's memo names (`rule`) when the ward's AI severity tier sized it (`sev`): the
 * tier thresholds (src/relief/oracle.ts TIER_THRESHOLDS), TIER_PERCENT and TIER_CAP_YEN. A grant without `rule` was paid
 * the flat amount, before tiers.
 */
export const TIERED_RULE = 'intl-tier/1';

type DonorGrantDecision = {
  amountRlusd: number;
  /** The donor's share in yen, before conversion to RLUSD at YEN_PER_RLUSD. */
  amountYen: number;
  donorId: DonorLayer['id'];
  donorTitle: string;
  eligible: boolean;
  /** The ward's severity tier this grant was sized by (TIERED_RULE); null for a grant the tier does not size. */
  tier: SeverityTier | null;
  reason: string;
  termSeconds: number;
  useRestriction: string;
  wallet: string;
};

export type EligibilityResult = {
  /** The most this evaluation pays the household across every donor: 支援法 第3条's highest amount (householdCapYen). */
  capYen: number;
  /** `hashGovId`: links a person's grants within one event. Unkeyed, so it never goes on the ledger as it is (see there). */
  govIdHash: string;
  eligible: boolean;
  grants: Array<DonorGrantDecision>;
  household: Household;
  reason: string;
  /** Whether govIdHash is in the municipality's resident register (RESIDENT_REGISTER). */
  registered: boolean;
  /** 災害救助法施行令 第1条第1項 第1号 or 第2号 met in the ward; null when neither (src/relief/law.ts). */
  reliefAct: ReliefActGround;
  /** 被災者生活再建支援法施行令 第1条 第1号〜第3号 met for the ward; null when the Support Act does not cover it. */
  supportAct: SupportActGround;
  /** The household's full amount under 支援法 第3条, in yen; 0 when its certificate class is outside the Act. */
  statuteYen: number;
  totalRlusd: number;
  /** The ward's AI severity tier the international grant is sized by; null: the flat rule, before tiers. */
  wardTier: SeverityTier | null;
  zone: DisasterZone;
};

export type EscrowGrantStatus = 'escrowed' | 'claimed' | 'expired_ready' | 'reclaimed';

/**
 * Open escrows still need their credentials (an older household's proxy claims with ECO_DAIRI), so a reset waits until
 * they are claimed or returned.
 */
export const openEscrowCount = (grants: ReadonlyArray<{ status: EscrowGrantStatus }>) =>
  grants.filter((grant) => grant.status === 'escrowed' || grant.status === 'expired_ready').length;

/** An escrow that is still open on the ledger: its closing transaction, if any, is not known yet. */
type OpenGrantState = {
  status: 'escrowed' | 'expired_ready';
  settleHash: string | null;
};

/** A closed escrow always carries the EscrowFinish or EscrowCancel that deleted its ledger object. */
export type SettledGrantState = {
  status: 'claimed' | 'reclaimed';
  settleHash: string;
};

export type GrantState = OpenGrantState | SettledGrantState;

/** One donor's RLUSD escrow to one household, as the ledger records it (src/relief/ledger.ts). */
export type LedgerEscrow = GrantState & {
  /** What the escrow locks on this network: the rule amount scaled by TESTNET_RLUSD_SCALE (ruleAmountRlusd undoes it). */
  lockedRlusd: number;
  cancelAfterUnix: number;
  condition: string | null;
  createHash: string;
  createdAtUnix: number;
  donorId: DonorLayer['id'];
  householdId: string;
  id: string;
  /** The relief memo's text as the EscrowCreate carried it; null when it has none. */
  memo: string | null;
  owner: string;
  sequence: number;
};

/** A LedgerEscrow with the display names, which need the UI's translation compiler to build. */
export type LedgerGrant = LedgerEscrow & {
  donorTitle: string;
  householdName: string;
  useRestriction: string;
  zoneName: string;
  /** Only on a repeat-disaster top-up: the ECO_RISAI events its household holds on the ledger (ledger.ts readReliefGrants). */
  heldEvents?: ReadonlyArray<string>;
};

type DisbursementEscrow = {
  lockedRlusd: number;
  /** The rule's exact RLUSD in micro-RLUSD (`bigint`, 1e-6); a donor's budget is kept in this unit. */
  ruleMicro: bigint;
  /** The rule's exact RLUSD (the memo's amount) for display. */
  ruleRlusd: number;
  createTx: TxJson;
  donorId: DonorLayer['id'];
  /** The claim code: whoever holds it can finish the escrow, and only to the household. */
  fulfillment: string;
};

/** One donor's flows, all in the rule's RLUSD (ruleAmountRlusd), so budget − held − paid out = remaining. */
type DonorFlowSummary = {
  budgetRlusd: number;
  claimedRlusd: number;
  donorId: DonorLayer['id'];
  donorTitle: string;
  escrowedRlusd: number;
  reclaimedRlusd: number;
  remainingRlusd: number;
  roleLabel: string;
};

/**
 * A commitment of the resident ID for this event, used to find a second grant to the same person. Unkeyed SHA-256 of a
 * short ID: anyone who knows the ID can find it, and a real ID space can be searched through. So it stays off the
 * ledger: the relief memo carries a keyed commitment of it instead (src/relief/ledger.ts residentRefs). Grants made
 * before that carry its first 16 hex as `govHash`.
 */
export const hashGovId = (mockGovId: string, eventCode = RELIEF_SCENARIO.eventCode): string =>
  bytesToHex(sha256(utf8(`${eventCode}:${mockGovId.trim().toUpperCase()}`)));

export const findZone = (zoneId: string): DisasterZone | undefined =>
  DISASTER_ZONES.find((item) => item.id === zoneId);

export const findHousehold = (householdId: string): Household | undefined =>
  MOCK_HOUSEHOLDS.find((hh) => hh.id === householdId);

/** The damage class as the disaster certificate names it, in the page language. */
export const homeDamageLabel = (damage: HomeDamage) =>
  ({
    demolished: () =>
      fbs('Demolished (unavoidable)', 'Disaster certificate class: 解体 (demolished)'),
    destroyed: () => fbs('Destroyed', 'Disaster certificate class: 全壊 (destroyed)'),
    half: () => fbs('Half-destroyed', 'Disaster certificate class: 半壊 (half-destroyed)'),
    large_scale_half: () =>
      fbs(
        'Large-scale half-destroyed',
        'Disaster certificate class: 大規模半壊 (large-scale half-destroyed)',
      ),
    long_term_evacuation: () =>
      fbs('Long-term evacuation', 'Disaster certificate class: 長期避難 (long-term evacuation)'),
    medium_scale_half: () =>
      fbs(
        'Medium-scale half-destroyed',
        'Disaster certificate class: 中規模半壊 (medium-scale half-destroyed)',
      ),
    partial: () => fbs('Partly damaged', 'Disaster certificate class: 一部損壊 (partly damaged)'),
    semi_half: () =>
      fbs('Semi-half-destroyed', 'Disaster certificate class: 準半壊 (semi-half-destroyed)'),
  })[damage]();

/** How the household will rebuild, in the page language. */
export const rebuildPlanLabel = (plan: RebuildPlan) =>
  ({
    build_or_buy: () => fbs('Build or buy', 'Household rebuild plan: build or buy a home'),
    rent: () => fbs('Rent', 'Household rebuild plan: rent a home (not public housing)'),
    repair: () => fbs('Repair', 'Household rebuild plan: repair the home'),
    undecided: () => fbs('Not decided yet', 'Household rebuild plan: not decided yet'),
  })[plan]();

const MICRO_PER_CENT = 10_000n;

const rlusdToMicro = (amount: number): bigint => toMicro(String(amount)) ?? 0n;

const roundToCentMicro = (numerator: bigint, denominator: bigint): bigint =>
  ((numerator * 100n * 2n + denominator) / (denominator * 2n)) * MICRO_PER_CENT;

/** Micro-RLUSD (`bigint`, 1e-6) to a cent-precision number for display/JSON, floored toward -Infinity so totals are never rounded up. */
export const microToDisplayRlusd = (micro: bigint): number => {
  const floored =
    micro >= 0n
      ? (micro / MICRO_PER_CENT) * MICRO_PER_CENT
      : -((-micro + MICRO_PER_CENT - 1n) / MICRO_PER_CENT) * MICRO_PER_CENT;

  return Number(formatMicro(floored));
};

/** Scale a micro-RLUSD amount down by `scale`, rounded half-up to the nearest cent in micro-RLUSD. */
export const scaledCentMicro = (amountMicro: bigint, scale: number): bigint => {
  const denom = BigInt(scale) * MICRO_PER_CENT;

  return ((amountMicro * 2n + denom) / (denom * 2n)) * MICRO_PER_CENT;
};

export const toRlusdMicro = (yen: number): bigint =>
  roundToCentMicro(BigInt(yen), BigInt(YEN_PER_RLUSD));

export const toRlusd = (yen: number) => microToDisplayRlusd(toRlusdMicro(yen));

/** What a testnet escrow locks of a rule amount (TESTNET_RLUSD_SCALE), to the cent in micro-RLUSD. */
export const testnetLockMicro = (amountMicro: bigint): bigint =>
  scaledCentMicro(amountMicro, TESTNET_RLUSD_SCALE);

/** What a testnet escrow locks of a rule amount (TESTNET_RLUSD_SCALE), to the cent. */
export const testnetLock = (amountRlusd: number) =>
  microToDisplayRlusd(testnetLockMicro(rlusdToMicro(amountRlusd)));

/** The international pool's amount at the ward's severity tier (TIERED_RULE): a share of its flat amount, capped. */
export const tieredYen = (flatYen: number, tier: SeverityTier) =>
  Math.min(Math.floor((flatYen * TIER_PERCENT[tier]) / 100), TIER_CAP_YEN);

/** What one donor owes the household in yen: the rule evaluateEligibility applies, without its wording. */
export const donorYen = (
  donor: Pick<DonorLayer, 'rule'>,
  household: Household,
  tier: SeverityTier | null = null,
) => {
  if (donor.rule !== 'non_statutory') {
    return stateShare(supportYen(household.damage, household.plan, household.householdSize === 1));
  }

  const flat = NON_STATUTORY_YEN[household.damage] ?? 0;

  return tier === null ? flat : tieredYen(flat, tier);
};

/** Every donor says no for the same reason; nothing is locked. */
const ineligible = ({
  base,
  donors,
  fullTerm,
  grantReason,
  reason,
}: {
  base: Omit<EligibilityResult, 'eligible' | 'grants' | 'reason' | 'totalRlusd' | 'wardTier'>;
  donors: ReadonlyArray<DonorLayer>;
  fullTerm: boolean;
  grantReason: string;
  reason: string;
}): EligibilityResult => ({
  ...base,
  eligible: false,
  grants: donors.map((donor) => ({
    amountRlusd: 0,
    amountYen: 0,
    donorId: donor.id,
    donorTitle: donor.title,
    eligible: false,
    reason: grantReason,
    tier: null,
    termSeconds: fullTerm ? donor.defaultTermSeconds : donor.demoTermSeconds,
    useRestriction: donor.useRestriction,
    wallet: donor.wallet,
  })),
  reason,
  totalRlusd: 0,
  wardTier: null,
});

type DonorShare = { reason: string; yen: number };

/** Whether the ward lies in the donor's published area (`DonorLayer.conditions.area`), read from its statutory grounds. */
export const coversZone = (donor: Pick<DonorLayer, 'conditions'>, zone: DisasterZone) =>
  (donor.conditions.area === 'relief_act'
    ? reliefActGround(zone, TOKYO)
    : supportActGround(zone, TOKYO)) !== null;

/** A donor's published area, in the page language. */
export const donorAreaLabel = (area: DonorLayer['conditions']['area']) =>
  area === 'relief_act'
    ? fbs(
        'wards the Disaster Relief Act applies to',
        'Relief donor condition: the donor pays only in wards where the Disaster Relief Act applies',
      )
    : fbs(
        'wards the Support Act covers',
        'Relief donor condition: the donor pays in every ward the Support Act covers',
      );

/**
 * What one donor owes the household, in yen, and why. The donor's published area and classes come first; then the
 * statute's half, or the donor's published criteria for non-statutory aid, sized by the ward's severity tier when one
 * is given.
 */
const donorShare = (
  donor: DonorLayer,
  household: Household,
  zone: DisasterZone,
  statuteYen: number,
  tier: SeverityTier | null,
): DonorShare => {
  const damage = homeDamageLabel(household.damage);

  if (!coversZone(donor, zone)) {
    return {
      reason: fbs(
        [
          'Outside this donor’s area: it pays only in ',
          fbs.param('area', donorAreaLabel(donor.conditions.area)),
        ],
        'Relief grant reason: the household’s ward is outside the area the donor publishes',
      ),
      yen: 0,
    };
  }

  if (!donor.conditions.damage.includes(household.damage)) {
    return {
      reason:
        donor.rule === 'non_statutory'
          ? fbs(
              'Outside this donor’s published criteria, which cover only half-destroyed and semi-half-destroyed homes',
              'Relief grant reason: the household’s damage class is not one the donor’s published criteria cover',
            )
          : fbs(
              [
                'Outside the Act: a home certified ',
                fbs.param('damage', damage),
                ' is not a disaster-stricken household under Article 2(ii)',
              ],
              'Relief grant reason: the damage class is not one the Support Act pays',
            ),
      yen: 0,
    };
  }

  const yen = donorYen(donor, household, tier);

  if (donor.rule === 'non_statutory' && tier !== null) {
    return {
      reason: fbs(
        [
          'Aid the law does not cover, under this donor’s published criteria: ',
          fbs.param('flat', donorYen(donor, household).toLocaleString('ja-JP')),
          ' yen for a home certified ',
          fbs.param('damage', damage),
          ', at ',
          fbs.param('percent', TIER_PERCENT[tier]),
          '% for the ward’s AI severity tier ',
          fbs.param('tier', tier),
          ' (at most ',
          fbs.param('cap', TIER_CAP_YEN.toLocaleString('ja-JP')),
          ' yen): ',
          fbs.param('yen', yen.toLocaleString('ja-JP')),
          ' yen',
        ],
        'Relief grant breakdown: aid the law does not cover, the donor’s published amount for the damage class sized by the ward’s AI severity tier and held to the donor’s per-household cap',
      ),
      yen,
    };
  }

  if (donor.rule === 'non_statutory') {
    return {
      reason: fbs(
        [
          'Aid the law does not cover, under this donor’s published criteria: ',
          fbs.param('yen', yen.toLocaleString('ja-JP')),
          ' yen for a home certified ',
          fbs.param('damage', damage),
        ],
        'Relief grant breakdown: aid the law does not cover, paid under the donor’s published criteria for a damage class the Act leaves out',
      ),
      yen,
    };
  }

  // Inside the Act's classes, only a medium-scale half-destroyed home with no rebuild plan comes to nothing (第3条第5項).
  if (yen === 0) {
    return {
      reason: fbs(
        'Nothing yet: a medium-scale half-destroyed home is paid once the household decides how it will rebuild (Article 3(5))',
        'Relief grant reason: the Support Act pays a medium-scale half-destroyed home only for a chosen rebuild plan',
      ),
      yen: 0,
    };
  }

  return {
    reason: fbs(
      [
        'Article 3: ',
        fbs.param('statute', statuteYen.toLocaleString('ja-JP')),
        ' yen (',
        fbs.param('damage', damage),
        ', ',
        fbs.param('plan', rebuildPlanLabel(household.plan)),
        fbs.param(
          'onePerson',
          household.householdSize === 1
            ? fbs(
                ', three quarters for one person',
                'Relief grant breakdown: one-person households receive 3/4 (Article 3(7))',
              )
            : '',
        ),
        '); half of it from this fund (Article 18): ',
        fbs.param('yen', yen.toLocaleString('ja-JP')),
        ' yen',
      ],
      'Relief grant breakdown: the Support Act amount for the household and this fund’s half',
    ),
    yen,
  };
};

/**
 * The rules /relief pays by, all deterministic and published: the resident ID must be in the municipal register, the
 * ward must be one the Support Act covers (src/relief/law.ts reads which ground from the ward's tally), each donor pays
 * only in its published area and for its published classes (`DonorLayer.conditions`), its share of the household's
 * amount under 支援法 第3条 or its published criteria for non-statutory aid, and all donors together pay no more than the
 * household ceiling (law.ts householdCapYen). The AI enters only as `wardTier`, the ward's severity tier in the
 * attestation (src/relief/oracle.ts attestedTier): it sizes the international pool's non-statutory grant (TIERED_RULE,
 * capped) and nothing else. Null is the flat rule grants made before tiers were paid by.
 */
export const evaluateEligibility = (
  household: Household,
  zone: DisasterZone,
  donors: ReadonlyArray<DonorLayer> = DONOR_LAYERS,
  fullTerm = false,
  wardTier: SeverityTier | null = null,
): EligibilityResult => {
  const govIdHash = hashGovId(household.mockGovId);
  const registered = RESIDENT_REGISTER.has(govIdHash);
  const reliefAct = reliefActGround(zone, TOKYO);
  const supportAct = supportActGround(zone, TOKYO);
  const onePerson = household.householdSize === 1;
  const statuteYen = supportYen(household.damage, household.plan, onePerson);
  const capYen = householdCapYen(onePerson);
  const base = {
    capYen,
    govIdHash,
    household,
    registered,
    reliefAct,
    statuteYen,
    supportAct,
    zone,
  };

  if (!registered) {
    return ineligible({
      base,
      donors,
      fullTerm,
      grantReason: fbs(
        'Not eligible: the resident ID has no match in the municipal register',
        'Relief grant reason: resident ID hash not in the mock municipal register',
      ),
      reason: fbs(
        'This resident ID has no match in the municipality’s register (compared by hash only), so no donor may pay it.',
        'Relief eligibility summary: resident ID hash not in the mock municipal register',
      ),
    });
  }

  if (supportAct === null) {
    const reason = fbs(
      [
        'Neither the Disaster Relief Act nor the Support Act covers ',
        fbs.param('zone', zone.name),
        ' on its count of damaged homes, so no donor may pay it.',
      ],
      'Relief eligibility summary: the ward meets no statutory ground',
    );

    return ineligible({ base, donors, fullTerm, grantReason: reason, reason });
  }

  // Each donor pays from what is left under the household ceiling, in donor order.
  let capLeft = capYen;

  const grants = donors.map((donor): DonorGrantDecision => {
    const tier = donor.rule === 'non_statutory' ? wardTier : null;
    const share = donorShare(donor, household, zone, statuteYen, tier);
    const yen = Math.min(share.yen, capLeft);

    capLeft -= yen;

    return {
      amountRlusd: toRlusd(yen),
      amountYen: yen,
      donorId: donor.id,
      donorTitle: donor.title,
      eligible: yen > 0,
      reason:
        yen < share.yen
          ? fbs(
              [
                fbs.param('reason', share.reason),
                '. Held to the household ceiling of ',
                fbs.param('cap', capYen.toLocaleString('ja-JP')),
                ' yen (Article 3): ',
                fbs.param('yen', yen.toLocaleString('ja-JP')),
                ' yen',
              ],
              'Relief grant reason: the donor’s share, cut so the household’s total stays within the Support Act’s highest amount',
            )
          : share.reason,
      tier,
      termSeconds: fullTerm ? donor.defaultTermSeconds : donor.demoTermSeconds,
      useRestriction: donor.useRestriction,
      wallet: donor.wallet,
    };
  });

  const totalRlusd = microToDisplayRlusd(
    grants.reduce((sum, item) => sum + toRlusdMicro(item.amountYen), 0n),
  );
  const matchedDonors = grants.filter((item) => item.eligible).length;

  return {
    ...base,
    eligible: matchedDonors > 0,
    grants,
    totalRlusd,
    wardTier,
    reason:
      matchedDonors > 0
        ? fbs(
            [
              fbs.param('zone', zone.name),
              ' is covered by the Support Act, so this household can receive ',
              fbs.param('total', totalRlusd.toLocaleString()),
              ' RLUSD in total. Matching funds: ',
              fbs.param('count', matchedDonors),
              '.',
            ],
            'Relief eligibility summary: total grant and number of matching donor funds',
          )
        : fbs(
            [
              'The ward is covered, but a home certified ',
              fbs.param('damage', homeDamageLabel(household.damage)),
              ' is paid by neither the Act nor any donor’s published criteria.',
            ],
            'Relief eligibility summary: covered ward, but the household’s damage class receives nothing',
          ),
  };
};

/** This disaster's eligibility credential type: one per account from this issuer while it exists (tecDUPLICATE). */
export const ELIGIBILITY_TYPE = risaiType(RELIEF_SCENARIO.eventCode);

// 被災者生活再建支援法施行令 第4条第2項 (e-Gov, law ID 410CO0000000361): the last Support Act application (加算支援金)
// is due within 37 months counted from the day the disaster struck. Eligibility for the event ends with it.
const RELIEF_PERIOD_MONTHS = 37;
const JST_OFFSET_MS = 9 * 60 * 60 * 1000;

/**
 * When an ECO_RISAI_<event> ends: midnight JST after the 37-month window closes. Counted from the scenario's quake date
 * for its own event, and from the issue day for an event the scenario gives no date (the aftershock, issued in the days
 * after it), which can only end later than the true date would. A day the target month lacks ends with that month.
 */
export const eligibilityExpiry = (eventCode: string, now: Date) => {
  const start = new Date(
    (eventCode === RELIEF_SCENARIO.eventCode
      ? Date.parse(RELIEF_SCENARIO.occurredAt)
      : now.getTime()) + JST_OFFSET_MS,
  );
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth() + RELIEF_PERIOD_MONTHS;
  const day = start.getUTCDate();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const end = day <= lastDay ? Date.UTC(year, month, day) : Date.UTC(year, month + 1, 1);

  return new Date(end - JST_OFFSET_MS);
};

/**
 * XLS-70 CredentialCreate for disaster eligibility; it carries no personal data. Its URI names the issuer's signed
 * document for the type (credentialDocumentUri) and it expires with the event's relief period (eligibilityExpiry).
 */
export const buildEligibilityCredentialTx = ({
  eventCode,
  issuer,
  now = new Date(),
  origin,
  result,
}: {
  /** The disaster whose ECO_RISAI_<event> this is: ELIGIBILITY_TYPE for the main one. */
  eventCode: string;
  issuer: string;
  now?: Date;
  /** The site that serves the issuer's DID and credential documents, such as https://xrp.eco. */
  origin: string;
  result: EligibilityResult;
}): TxJson =>
  credentialCreateTx({
    expiresAt: eligibilityExpiry(eventCode, now),
    issuer,
    kind: 'RISAI',
    // No resident hash here: the credential sits on the household's account, so one would tie the ID to the address
    // twice over. The one-grant-per-person check reads it from the relief memo only.
    link: credentialDocumentUri(origin, issuer, `ECO_RISAI_${eventCode}`),
    subject: result.household.wallet,
    type: risaiType(eventCode),
  });

/**
 * What a grant's claim code is derived from: its donor, the person and its CancelAfter (Ripple epoch seconds). `person`
 * is what the memo names the resident by (the keyed commitment, or the unkeyed hash on grants made before it), so the
 * code can be worked out again from the escrow.
 */
export const claimKey = (donorId: string, person: string, cancelAfterRipple: number) =>
  `${donorId}\n${person.slice(0, 16)}\n${cancelAfterRipple}`;

/** One RLUSD TokenEscrow (XLS-85) per eligible donor layer, each from that donor's own account. */
export const buildDisbursementEscrows = ({
  now,
  oracle,
  person,
  preimageOf,
  result,
}: {
  now: Date;
  /** SHA-256 of the event's damage-oracle attestation (src/relief/oracle.ts), carried as `orc`; absent before one exists. */
  oracle?: string;
  /** The keyed resident commitment the memo carries (residentRefs); absent where no key is held (Verify, a preview). */
  person?: string;
  /** Derives each claim code's preimage from a server secret (src/demo/keys.ts claimPreimage). */
  preimageOf?: (key: string) => Uint8Array;
  result: EligibilityResult;
}): Array<DisbursementEscrow> =>
  result.grants
    .filter((grant) => grant.eligible)
    .flatMap((grant) => {
      // What this network locks of the rule's amount. A rule amount under 50 RLUSD locks under half a cent at
      // TESTNET_RLUSD_SCALE (1/10,000) and rounds to 0; that layer is skipped instead of sending an escrow of nothing.
      const ruleMicro = rlusdToMicro(grant.amountRlusd);
      const lockedMicro = testnetLockMicro(ruleMicro);

      if (lockedMicro <= 0n) {
        return [];
      }

      const cancelAfterRipple = rippleTime(now) + grant.termSeconds;

      // From a secret the caller holds (`preimageOf`), never from public data alone: anything computable from the ledger
      // would let anyone finish early. Random when there is no secret (a plan previewed in the browser).
      const { condition, fulfillment } = preimageOf
        ? conditionOf(
            preimageOf(claimKey(grant.donorId, person ?? result.govIdHash, cancelAfterRipple)),
          )
        : newCondition();

      // What the grant rests on, under short keys (the memo is capped at 1 KB): the ward's Support Act ground (`act`),
      // the certificate class and rebuild plan, and the donor's share in yen. Verify re-derives each from the code.
      // `person` names the resident only to someone holding the key; `orc` names the damage-oracle attestation the
      // grant was made beside, which Verify fetches and recomputes (src/relief/oracle.ts verifyOracle). A grant the
      // ward's severity tier sized names the rule (`rule`) and the tier (`sev`, not `tier`: ruleAmountMicro reads that
      // key as the pre-statute scale); the tier is the one in the attestation `orc` names, 0 without one.
      const fields = {
        act: result.supportAct,
        damage: result.household.damage,
        donor: grant.donorId,
        event: RELIEF_SCENARIO.eventCode,
        plan: result.household.plan,
        use: grant.useRestriction,
        yen: grant.amountYen,
        zone: result.zone.id,
      };
      const tiered =
        grant.tier === null ? fields : { ...fields, rule: TIERED_RULE, sev: grant.tier };
      const named = person === undefined ? tiered : { ...tiered, person };
      const reliefMemo = memo('relief', oracle === undefined ? named : { ...named, orc: oracle });

      const createTx = escrowCreateTx({
        account: grant.wallet,
        amount: rlusdAmount(formatMicro(lockedMicro), RELIEF_SCENARIO.rlusdIssuer),
        condition,
        destination: result.household.wallet,
        memos: [reliefMemo],
        now,
        termSeconds: grant.termSeconds,
      });

      return [
        {
          createTx,
          donorId: grant.donorId,
          fulfillment,
          lockedRlusd: microToDisplayRlusd(lockedMicro),
          ruleMicro,
          ruleRlusd: microToDisplayRlusd(ruleMicro),
        },
      ];
    });

/** The international pool: the donor whose published criteria pay non-statutory aid (src/demo/scenario.ts). */
export const internationalPool = (): DonorLayer => {
  const pool = DONOR_LAYERS.find((item) => item.rule === 'non_statutory');

  if (!pool) {
    throw new Error('No donor layer pays non-statutory aid.');
  }

  return pool;
};

/** A top-up's claim-code layer: its own per aftershock, so it never shares a layer's claim code. */
const topUpLayer = (donorId: string, eventCode: string) => `${donorId}:topup:${eventCode}`;

const topUpMemo = v.object({ event: v.string(), topup: v.optional(v.string()) });

/** The aftershock a repeat-disaster top-up pays for, from its relief memo; null for any other grant. */
export const topUpEventOf = (memo: string | null): string | null => {
  try {
    const parsed = v.safeParse(topUpMemo, JSON.parse(memo ?? ''));

    return parsed.success && parsed.output.topup !== undefined ? parsed.output.event : null;
  } catch {
    return null;
  }
};

/** The donor part of a grant's claim key (`claimKey`): a top-up's differs from its donor's ordinary layer. */
export const claimLayerOf = ({ donorId, memo }: Pick<LedgerEscrow, 'donorId' | 'memo'>) => {
  const eventCode = topUpEventOf(memo);

  return eventCode === null ? donorId : topUpLayer(donorId, eventCode);
};

type TopUpDecision = DonorGrantDecision & {
  /** The later event whose credential the household holds too: the top-up pays for it. */
  eventCode: string;
  /** This disaster: the credential the household holds first. */
  priorEventCode: string;
};

const topUpReason = ({
  hasLater,
  hasPrior,
  later,
  qualifies,
}: {
  hasLater: boolean;
  hasPrior: boolean;
  /** Whether the top-up's event comes after the disaster it follows: a disaster never tops itself up. */
  later: boolean;
  qualifies: boolean;
}) => {
  if (!later) {
    return fbs(
      'A top-up pays for a later event than the disaster it follows, so none applies here.',
      'Repeat-disaster top-up reason: the top-up event is not later than this disaster',
    );
  }

  if (!qualifies) {
    return fbs(
      'This household does not qualify for the disaster, so no top-up applies.',
      'Repeat-disaster top-up reason: household does not qualify for the disaster',
    );
  }

  if (!hasPrior) {
    return fbs(
      'This disaster’s eligibility credential is not on the ledger, so no top-up.',
      'Repeat-disaster top-up reason: household does not hold this disaster’s credential',
    );
  }

  if (!hasLater) {
    return fbs(
      'The aftershock’s eligibility credential is not on the ledger, so no top-up.',
      'Repeat-disaster top-up reason: household does not hold the aftershock’s credential',
    );
  }

  return fbs(
    [
      'Repeat-disaster top-up: ',
      fbs.param('yen', REPEAT_TOPUP_YEN.toLocaleString('ja-JP')),
      ' yen for a household holding this disaster’s and the aftershock’s credentials. On top of the statutory aid, the international relief fund pays it under its published criteria.',
    ],
    'Repeat-disaster top-up reason: the international pool’s flat amount for a household holding both credentials',
  );
};

/**
 * The repeat-disaster top-up, decided from the ledger: a household that qualifies for the disaster (`result`) and holds
 * this disaster's credential and the later event's (`held`, read from account_objects) gets the pool's flat
 * REPEAT_TOPUP_YEN. No statute provides it: it is the app's decision, and Verify re-derives it from the same credentials.
 */
export const evaluateTopUp = (
  result: EligibilityResult,
  held: ReadonlySet<string>,
  eventCode: string,
  fullTerm = false,
): TopUpDecision => {
  const pool = internationalPool();
  const priorEventCode = RELIEF_SCENARIO.eventCode;
  const hasPrior = held.has(priorEventCode);
  const hasLater = held.has(eventCode);
  const later = eventCode !== priorEventCode;
  const eligible = result.eligible && later && hasPrior && hasLater;

  return {
    amountRlusd: eligible ? toRlusd(REPEAT_TOPUP_YEN) : 0,
    amountYen: eligible ? REPEAT_TOPUP_YEN : 0,
    donorId: pool.id,
    donorTitle: pool.title,
    eligible,
    eventCode,
    priorEventCode,
    reason: topUpReason({ hasLater, hasPrior, later, qualifies: result.eligible }),
    tier: null,
    termSeconds: fullTerm ? pool.defaultTermSeconds : pool.demoTermSeconds,
    useRestriction: pool.useRestriction,
    wallet: pool.wallet,
  };
};

/** The top-up's one escrow from the pool's account, claimed with its own code (its claim key is `topUpLayer`). */
export const buildTopUpEscrow = ({
  decision,
  now,
  person,
  preimageOf,
  result,
}: {
  decision: TopUpDecision;
  now: Date;
  /** The keyed resident commitment the memo carries (residentRefs); absent where no key is held. */
  person?: string;
  /** Derives the claim code's preimage from a server secret (src/demo/keys.ts claimPreimage). */
  preimageOf?: (key: string) => Uint8Array;
  result: EligibilityResult;
}): DisbursementEscrow | null => {
  // Same floor as the layers: a rule amount that locks under half a cent is not sent as an escrow of nothing.
  const ruleMicro = rlusdToMicro(decision.amountRlusd);
  const lockedMicro = testnetLockMicro(ruleMicro);

  if (!decision.eligible || lockedMicro <= 0n) {
    return null;
  }

  const cancelAfterRipple = rippleTime(now) + decision.termSeconds;
  const key = claimKey(
    topUpLayer(decision.donorId, decision.eventCode),
    person ?? result.govIdHash,
    cancelAfterRipple,
  );
  const { condition, fulfillment } = preimageOf ? conditionOf(preimageOf(key)) : newCondition();

  const fields = {
    act: result.supportAct,
    damage: result.household.damage,
    donor: decision.donorId,
    event: decision.eventCode,
    plan: result.household.plan,
    topup: decision.priorEventCode,
    use: decision.useRestriction,
    yen: decision.amountYen,
    zone: result.zone.id,
  };
  const reliefMemo = memo('relief', person === undefined ? fields : { ...fields, person });

  const createTx = escrowCreateTx({
    account: decision.wallet,
    amount: rlusdAmount(formatMicro(lockedMicro), RELIEF_SCENARIO.rlusdIssuer),
    condition,
    destination: result.household.wallet,
    memos: [reliefMemo],
    now,
    termSeconds: decision.termSeconds,
  });

  return {
    createTx,
    donorId: decision.donorId,
    fulfillment,
    lockedRlusd: microToDisplayRlusd(lockedMicro),
    ruleMicro,
    ruleRlusd: microToDisplayRlusd(ruleMicro),
  };
};

const toLedgerEscrow = (grant: LedgerGrant): Escrow => {
  const escrow: Escrow = {
    Account: grant.owner,
    Amount: rlusdAmount(formatMicro(rlusdToMicro(grant.lockedRlusd)), RELIEF_SCENARIO.rlusdIssuer),
    CancelAfter: grant.cancelAfterUnix - RIPPLE_EPOCH,
    Destination: findHousehold(grant.householdId)?.wallet ?? '',
    PreviousTxnID: grant.createHash,
    sequence: grant.sequence,
  };

  if (grant.condition) {
    escrow.Condition = grant.condition;
  }

  return escrow;
};

// The release cites the credential the ledger checked: the household's own (a top-up's: the aftershock's), or the
// accredited proxy's ECO_DAIRI when the proxy finishes it; the return says why the money went back.
export const buildClaimTx = (
  grant: LedgerGrant,
  submitter: string,
  fulfillment: string,
  { byProxy = false }: { byProxy?: boolean } = {},
): TxJson => {
  const event = topUpEventOf(grant.memo) ?? RELIEF_SCENARIO.eventCode;

  return {
    ...escrowFinishTx(submitter, toLedgerEscrow(grant), fulfillment),
    Memos: [memo('release', { credential: byProxy ? 'ECO_DAIRI' : `ECO_RISAI_${event}`, event })],
  };
};

export const buildReclaimTx = (grant: LedgerGrant, submitter: string): TxJson => ({
  ...escrowCancelTx(submitter, toLedgerEscrow(grant)),
  Memos: [memo('return', { reason: 'expired' })],
});

const LEGACY_TIER_SCALE = 20;

const grantMemoScale = v.object({
  tier: v.optional(v.string()),
  yen: v.optional(v.number()),
});

/** What the escrows of one evaluation lock on this network: each eligible grant is scaled and rounded on its own. */
export const testnetLockTotal = (
  grants: ReadonlyArray<Pick<DonorGrantDecision, 'amountRlusd' | 'eligible'>>,
) =>
  microToDisplayRlusd(
    grants
      .filter((grant) => grant.eligible)
      .reduce((total, grant) => total + testnetLockMicro(rlusdToMicro(grant.amountRlusd)), 0n),
  );

/**
 * Rule-scale micro-RLUSD committed by an escrow: statutory escrows record their exact `yen` in the memo so later
 * testnet scale changes do not distort budgets; pre-statute `tier` escrows used 1/20 scale; plain escrows without a
 * memo fall back to the current TESTNET_RLUSD_SCALE.
 */
export const ruleAmountMicro = (grant: Pick<LedgerEscrow, 'lockedRlusd' | 'memo'>): bigint => {
  const lockedMicro = rlusdToMicro(grant.lockedRlusd);
  const fallback = () => lockedMicro * BigInt(TESTNET_RLUSD_SCALE);

  if (!grant.memo) {
    return fallback();
  }

  let raw: unknown;

  try {
    raw = JSON.parse(grant.memo);
  } catch {
    // Non-JSON memo falls through to the current testnet scale.
    return fallback();
  }

  const parsed = v.safeParse(grantMemoScale, raw);

  if (!parsed.success) {
    return fallback();
  }

  if (parsed.output.yen !== undefined && parsed.output.yen > 0) {
    return toRlusdMicro(parsed.output.yen);
  }

  if (parsed.output.tier !== undefined) {
    return lockedMicro * BigInt(LEGACY_TIER_SCALE);
  }

  return fallback();
};

/** Rule-scale RLUSD committed by an escrow, floored at sub-cent for display. */
export const ruleAmountRlusd = (grant: Pick<LedgerEscrow, 'lockedRlusd' | 'memo'>): number =>
  microToDisplayRlusd(ruleAmountMicro(grant));

/**
 * What is left of a donor's budget, in the rule's micro-RLUSD: the budget less what its escrows hold or paid out.
 */
export const budgetLeftMicro = (grants: ReadonlyArray<LedgerEscrow>, donor: DonorLayer): bigint =>
  rlusdToMicro(donor.budgetRlusd) -
  grants
    .filter(
      (grant) =>
        grant.donorId === donor.id &&
        (grant.status === 'escrowed' ||
          grant.status === 'expired_ready' ||
          grant.status === 'claimed'),
    )
    .reduce((total, grant) => total + ruleAmountMicro(grant), 0n);

/**
 * What is left of a donor's budget, in the rule's RLUSD (floored at sub-cent for display).
 */
export const budgetLeft = (grants: ReadonlyArray<LedgerEscrow>, donor: DonorLayer) =>
  microToDisplayRlusd(budgetLeftMicro(grants, donor));

/** Each donor's flows over every escrow on the ledger. */
export const summarizeDonorFlows = (
  grants: ReadonlyArray<LedgerGrant>,
  donors: ReadonlyArray<DonorLayer> = DONOR_LAYERS,
): Array<DonorFlowSummary> =>
  donors.map((donor) => {
    const owned = grants.filter((grant) => grant.donorId === donor.id);

    const sum = (statuses: ReadonlySet<EscrowGrantStatus>) =>
      microToDisplayRlusd(
        owned
          .filter((grant) => statuses.has(grant.status))
          .reduce((total, grant) => total + ruleAmountMicro(grant), 0n),
      );

    const remainingMicro = budgetLeftMicro(grants, donor);

    return {
      budgetRlusd: donor.budgetRlusd,
      claimedRlusd: sum(new Set<EscrowGrantStatus>(['claimed'])),
      donorId: donor.id,
      donorTitle: donor.title,
      escrowedRlusd: sum(new Set<EscrowGrantStatus>(['escrowed', 'expired_ready'])),
      reclaimedRlusd: sum(new Set<EscrowGrantStatus>(['reclaimed'])),
      remainingRlusd: microToDisplayRlusd(remainingMicro > 0n ? remainingMicro : 0n),
      roleLabel: donor.roleLabel,
    };
  });
