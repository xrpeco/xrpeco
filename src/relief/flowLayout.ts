import { type LedgerGrant, ruleAmountRlusd } from './engine.ts';
import type { DonorLayer } from './types.ts';

export const FLOW_COL_X = [24, 320, 626] as const;
export const FLOW_NODE_W = 210;
export const FLOW_NODE_H = 44;

type FlowGrant = Pick<
  LedgerGrant,
  'donorId' | 'donorTitle' | 'householdId' | 'householdName' | 'lockedRlusd' | 'memo' | 'status'
>;

type FlowDonor = Pick<DonorLayer, 'id'>;

type FlowLeftLink = {
  amount: number;
  donorId: DonorLayer['id'];
  donorTitle: string;
  householdId: string;
  householdName: string;
  key: string;
};

type FlowRightLink = {
  amount: number;
  householdId: string;
  householdName: string;
  key: string;
  status: LedgerGrant['status'];
};

export type FlowLayout = {
  donorY: ReadonlyMap<DonorLayer['id'], number>;
  height: number;
  householdTotals: ReadonlyMap<string, number>;
  households: ReadonlyArray<readonly [string, string]>;
  householdY: ReadonlyMap<string, number>;
  leftLinks: ReadonlyArray<FlowLeftLink>;
  maxAmount: number;
  rightLinks: ReadonlyArray<FlowRightLink>;
  statusTotals: ReadonlyMap<LedgerGrant['status'], number>;
  statusY: ReadonlyMap<LedgerGrant['status'], number>;
};

/**
 * Vertical centre of node `index` in a column of `count` nodes. The top margin is 44px.
 */
export function flowNodeY(index: number, count: number, height: number) {
  const span = height - 64;
  const step = span / Math.max(count, 1);

  return 44 + step * index + Math.max(0, (step - FLOW_NODE_H) / 2);
}

export function flowStrokeWidth(amount: number, maxAmount: number) {
  return 2.5 + 15.5 * (amount / maxAmount);
}

/** The RLUSD label sits on a pill; it is at least 66px wide so short amounts stay readable. */
export function flowPill(label: string, midX: number, midY: number) {
  const width = Math.max(66, label.length * 7 + 12);

  return { label, textY: midY - 5, width, x: midX - width / 2, y: midY - 17 };
}

export function flowBezier(x1: number, y1: number, x2: number, y2: number) {
  const dx = (x2 - x1) * 0.5;

  return `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`;
}

export function buildFlowLayout(
  donors: ReadonlyArray<FlowDonor>,
  grants: ReadonlyArray<FlowGrant>,
  statusIds: ReadonlyArray<LedgerGrant['status']>,
): FlowLayout {
  const households = [...new Map(grants.map((g) => [g.householdId, g.householdName])).entries()];
  const maxRows = Math.max(donors.length, households.length, statusIds.length, 1);
  const height = Math.max(260, maxRows * 68 + 52);

  const donorY = new Map(donors.map((d, i) => [d.id, flowNodeY(i, donors.length, height)]));
  const householdY = new Map(
    households.map(([id], i) => [id, flowNodeY(i, households.length, height)]),
  );
  const statusY = new Map(statusIds.map((id, i) => [id, flowNodeY(i, statusIds.length, height)]));

  // One link per donor-household pair and per household-status pair, so grants aggregate.
  const leftByKey = new Map<string, FlowLeftLink>();
  const rightByKey = new Map<string, FlowRightLink>();
  const householdTotals = new Map<string, number>();
  const statusTotals = new Map<LedgerGrant['status'], number>();

  for (const grant of grants) {
    const amount = ruleAmountRlusd(grant);
    const leftKey = `${grant.donorId}->${grant.householdId}`;
    const left = leftByKey.get(leftKey);
    leftByKey.set(leftKey, {
      amount: (left?.amount ?? 0) + amount,
      donorId: grant.donorId,
      donorTitle: grant.donorTitle,
      householdId: grant.householdId,
      householdName: grant.householdName,
      key: leftKey,
    });

    const rightKey = `${grant.householdId}->${grant.status}`;
    const right = rightByKey.get(rightKey);
    rightByKey.set(rightKey, {
      amount: (right?.amount ?? 0) + amount,
      householdId: grant.householdId,
      householdName: grant.householdName,
      key: rightKey,
      status: grant.status,
    });

    householdTotals.set(grant.householdId, (householdTotals.get(grant.householdId) ?? 0) + amount);
    statusTotals.set(grant.status, (statusTotals.get(grant.status) ?? 0) + amount);
  }

  const leftLinks = [...leftByKey.values()];
  const rightLinks = [...rightByKey.values()];
  const maxAmount = Math.max(
    1,
    ...leftLinks.map((l) => l.amount),
    ...rightLinks.map((r) => r.amount),
  );

  return {
    donorY,
    height,
    householdTotals,
    households,
    householdY,
    leftLinks,
    maxAmount,
    rightLinks,
    statusTotals,
    statusY,
  };
}
