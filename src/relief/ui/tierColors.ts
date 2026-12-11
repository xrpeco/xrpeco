import type { SeverityTier } from '../oracle.ts';

// Heat colours for the damage oracle's severity tiers (src/relief/oracle.ts severityTier), shared by the damage map and
// the score bars so a ward reads the same colour in both. Fixed, not theme colours: on the darkened map tiles and in
// either theme they must stay a grey-to-red heat scale.
export const TIER_COLORS: Record<SeverityTier, string> = {
  0: '#94a3b8',
  1: '#facc15',
  2: '#f97316',
  3: '#dc2626',
};
