import type { Prefecture } from '../lib/prefectures.ts';
import type { DisasterReport, Tsunami } from './disaster.ts';

export const STALE_MS = 20 * 60_000;

// A source that failed this time keeps its last saved copy. P2P covers all of Japan, so its copy
// fills in for any prefecture; JMA warnings only for the same one.
export const withSaved = (next: DisasterReport, saved: DisasterReport | null): DisasterReport => ({
  ...next,
  jma: next.jma ?? (saved?.prefecture === next.prefecture ? (saved.jma ?? null) : null),
  p2p: next.p2p ?? saved?.p2p ?? null,
});

export const savedFor = (
  saved: DisasterReport | null,
  prefecture: Prefecture,
): DisasterReport | null => (saved?.prefecture === prefecture ? saved : null);

// P2P writes JST as "2026/11/21 19:09:00"; the year and seconds only cost width on a phone.
export const shortTime = (time: string) => time.slice(5, 16);

export const isStale = (fetchedAt: number, now: number) => now - fetchedAt > STALE_MS;

export const intensityClass = (scale: number) =>
  scale >= 55
    ? 'bg-error text-error-content'
    : scale >= 45
      ? 'bg-warning text-warning-content'
      : 'bg-base-200';

export const levelClass = (level: number) =>
  level >= 40
    ? 'badge badge-error'
    : level >= 30
      ? 'badge badge-warning'
      : 'badge badge-soft badge-warning';

// Without the prefecture's office (report still loading or failed), the page opens on the national map.
export const jmaWarningPage = (office: string | undefined) =>
  office
    ? `https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=${office}`
    : 'https://www.jma.go.jp/bosai/warning/';

// Bulletins come newest first and each one replaces the last: a lifted one (cancelled) means none is in force.
export const activeTsunamiAreas = (tsunamis: ReadonlyArray<Tsunami>) =>
  tsunamis
    .slice(0, 1)
    .filter((tsunami) => !tsunami.cancelled)
    .flatMap((tsunami) => tsunami.areas);

// Any grade above advisory makes the count red; advisories alone stay amber.
export const tsunamiBadgeTone = (areas: ReadonlyArray<{ grade: string }>) =>
  areas.some((area) => area.grade !== 'Watch') ? 'badge-error' : 'badge-warning';
