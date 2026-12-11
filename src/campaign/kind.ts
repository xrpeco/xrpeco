import type { CampaignKind } from '../../db/schema.ts';

type SonaeFields = {
  condition: string | null;
  kind: CampaignKind;
};

/**
 * A pledge (SONAE) box writes `condition` when it is created (src/fate/server.ts), and a RELIEF box never does. Its
 * `fulfillment` is not part of the proof: the campaign view withholds it until release (src/fate/views.ts), so every
 * visitor of an unreleased box sees null there.
 */
export const isSonae = <T extends SonaeFields>(
  campaign: T,
): campaign is T & { condition: string } =>
  campaign.kind === 'SONAE' && campaign.condition !== null;
