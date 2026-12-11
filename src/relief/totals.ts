import { type Municipality, type Prefecture, supportActGround } from './law.ts';

type DonorFlow = { escrowedRlusd: number; claimedRlusd: number; reclaimedRlusd: number };

const sum = (flows: ReadonlyArray<DonorFlow>, key: keyof DonorFlow) =>
  flows.reduce((total, flow) => total + flow[key], 0);

export const reliefTotals = (
  flows: ReadonlyArray<DonorFlow>,
  grants: ReadonlyArray<{ status: string }>,
) => ({
  activeCount: grants.filter((g) => g.status === 'escrowed' || g.status === 'expired_ready').length,
  expiredReadyCount: grants.filter((g) => g.status === 'expired_ready').length,
  totalClaimed: sum(flows, 'claimedRlusd'),
  totalEscrowed: sum(flows, 'escrowedRlusd'),
  totalReclaimed: sum(flows, 'reclaimedRlusd'),
});

export const eligibleZoneCount = (zones: ReadonlyArray<Municipality>, prefecture: Prefecture) =>
  zones.filter((zone) => supportActGround(zone, prefecture) !== null).length;
