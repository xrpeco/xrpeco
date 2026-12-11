import type { CampaignKind } from '../../db/schema.ts';
import { GOAL_MAX_DROPS } from '../fate/campaignLimits.ts';

// ~100 m, the same rounding the server applies.
export function roundCoordinate(value: number): number {
  return Math.round(value * 1000) / 1000;
}

// The deadline is the end of its local day, not midnight UTC.
export function deadlineTimestamp(deadline: string): number {
  return new Date(`${deadline}T23:59:59`).getTime();
}

// The server refuses a deadline over 3 years out; a day less keeps the local 23:59 inside it.
export function maxDeadlineDate(nowMs: number): string {
  return new Date(nowMs + 3 * 365 * 86_400_000 - 86_400_000).toLocaleDateString('sv-SE');
}

export function goalAboveMax(goalDrops: bigint | null): boolean {
  return goalDrops !== null && goalDrops > BigInt(GOAL_MAX_DROPS);
}

export function campaignFormBlocked(input: {
  title: string;
  kind: CampaignKind;
  prefecture: string;
  goal: string;
  goalDrops: bigint | null;
  url: string;
  pending: boolean;
  online: boolean;
}): boolean {
  return (
    input.pending ||
    !input.title.trim() ||
    (input.kind === 'SONAE' && !input.prefecture) ||
    (input.goal !== '' && (!input.goalDrops || goalAboveMax(input.goalDrops))) ||
    (input.url !== '' && !input.url.startsWith('https://')) ||
    !input.online
  );
}
