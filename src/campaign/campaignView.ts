import type { Flow } from '../xrpl/ledger.ts';
import type { RlusdFlow } from '../xrpl/rlusd.ts';
import { giftsSince, giftStats, type GiftStats, hasEnded } from './stats.ts';

export const sum = (flows: ReadonlyArray<{ drops: bigint }>) =>
  flows.reduce((total, flow) => total + flow.drops, 0n);

export const msOf = (value: Date | number | string | null | undefined) =>
  value == null ? null : new Date(value).getTime();

// Only a RELIEF box stops taking gifts at its deadline here; a disaster fund keeps its own rules (SonaePanel).
export const campaignEnded = (kind: string, deadlineMs: number | null, now: number) =>
  kind === 'RELIEF' && hasEnded(deadlineMs, now);

type IndexedFigures = {
  averageDrops: number;
  donors: number;
  gifts: number;
  lastGiftAt: number | null;
  medianDrops: number;
  paidOutDrops: number;
  receivedDrops: number;
};

type CampaignFigures = {
  paidOut: bigint;
  /** Donors and median are still the index's and miss the gifts it has not reached. */
  pending: boolean;
  stats: GiftStats;
};

// Gifts the index has not reached yet (a cron every 2 minutes, a share of its reads) are added on top of its figures.
// With every row loaded the page counts all figures itself; otherwise donors and median wait for the index.
export const campaignFigures = ({
  ahead,
  complete,
  donations,
  index,
  openedAt,
  spent,
}: {
  ahead: ReadonlyArray<Flow>;
  /** `donations` is the box's whole gift history, not just the newest page. */
  complete: boolean;
  donations: ReadonlyArray<Flow>;
  index: IndexedFigures | null;
  openedAt: number;
  spent: ReadonlyArray<Flow>;
}): CampaignFigures => {
  if (!index) {
    return { paidOut: sum(spent), pending: false, stats: giftStats(donations) };
  }
  const aheadGifts = giftsSince(ahead, openedAt);
  const paidOut =
    BigInt(index.paidOutDrops) + sum(ahead.filter((flow) => flow.direction === 'out'));

  if (aheadGifts.length > 0 && complete) {
    return { paidOut, pending: false, stats: giftStats(donations) };
  }
  const count = index.gifts + aheadGifts.length;
  const total = BigInt(index.receivedDrops) + sum(aheadGifts);

  return {
    paidOut,
    pending: aheadGifts.length > 0,
    stats: {
      average: aheadGifts.length > 0 ? total / BigInt(count) : BigInt(index.averageDrops),
      count,
      donors: index.donors,
      last:
        Math.max(index.lastGiftAt ?? 0, ...aheadGifts.map((flow) => flow.closedAt ?? 0)) || null,
      median: BigInt(index.medianDrops),
      total,
    },
  };
};

// Counted from the ledger's RLUSD rows only when the index is not there; the index's own total is used otherwise.
export const receivedRlusd = (flows: ReadonlyArray<RlusdFlow>, openedAt: number) =>
  flows.reduce(
    (total, flow) =>
      flow.direction === 'in' && flow.closedAt !== null && flow.closedAt >= openedAt
        ? total + flow.micro
        : total,
    0n,
  );

// A stored URL that does not parse is not shown, so one bad row cannot crash the page.
export const siteOf = (url: string | null | undefined) =>
  url && URL.canParse(url) ? new URL(url) : null;

export type CranesTabMode = 'error' | 'loading' | 'offline' | 'hidden' | 'empty' | 'cranes';

// Order matters: a failed book read beats the spinner, and the offline note only shows when nothing is cached.
export const cranesTabMode = ({
  bookFailed,
  count,
  givesThroughPage,
  hasIndex,
  isRelief,
  loading,
  hasGifts,
  online,
}: {
  bookFailed: boolean;
  count: number;
  givesThroughPage: boolean;
  hasIndex: boolean;
  isRelief: boolean;
  loading: boolean;
  hasGifts: boolean;
  online: boolean;
}): CranesTabMode => {
  if (!hasIndex && bookFailed) {
    return 'error';
  }

  if (loading) {
    return 'loading';
  }

  if (!online && count === 0) {
    return 'offline';
  }

  if (!hasGifts && (!givesThroughPage || !isRelief)) {
    return 'hidden';
  }

  return hasGifts ? 'cranes' : 'empty';
};

const NEW_FOR_MS = 72 * 60 * 60 * 1000;

export const isNewCampaign = (createdAt: string, now: number) =>
  now - new Date(createdAt).getTime() < NEW_FOR_MS;
