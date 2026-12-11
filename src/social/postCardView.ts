import { fbs } from 'fbtee';
import { placeName, type Place } from '../geo/place.ts';
import type { TrustLevel } from './moderation.ts';

export const trustCardBorder = (level: TrustLevel): string | null => {
  if (level === 'flagged') {
    return 'border-error/60';
  }
  if (level === 'caution') {
    return 'border-warning/60';
  }
  return null;
};

export const trustAlertTone = (level: TrustLevel) =>
  level === 'flagged' ? 'border-error/60 bg-error/15' : 'border-warning/60 bg-warning/15';

type Badge = { badge: string; label: () => string };

// Posts are signed text kept off the ledger (docs/tx/pseudo.md), so the wording names the wallet key, never XRPL.
export const signatureBadge = (ok: boolean): Badge =>
  ok
    ? {
        badge: 'badge badge-soft badge-success badge-sm gap-1',
        label: () =>
          fbs(
            "Signed with the poster's wallet key (not on the ledger)",
            'Board: signature badge, the post signature was checked in this browser',
          ),
      }
    : {
        badge: 'badge badge-error badge-sm gap-1',
        label: () =>
          fbs(
            'The signature does not match',
            'Board: signature badge, the post text is not what was signed',
          ),
      };

export const contentBadge = (level: TrustLevel): Badge | null => {
  if (level === 'caution') {
    return {
      badge: 'badge badge-warning badge-sm gap-1',
      label: () => fbs('Possible misinformation', 'Board trust badge: caution'),
    };
  }
  if (level === 'flagged') {
    return {
      badge: 'badge badge-error badge-sm gap-1',
      label: () => fbs('Hoax or scam warning', 'Board trust badge: flagged'),
    };
  }
  return null;
};

export const placeLabel = (place: Place, shownPrefecture: string | null, locale: string) =>
  shownPrefecture === place.prefecture ? place.municipality : placeName(place, locale);

export const absoluteTime = (at: number, locale: string) =>
  new Date(at * 1000).toLocaleString(locale, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: 'Asia/Tokyo',
  });
