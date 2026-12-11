import * as v from 'valibot';
import {
  PREFECTURES,
  prefectureName,
  prefectureOfJis,
  type Prefecture,
} from '../lib/prefectures.ts';
import { round, type LatLng } from './geo.ts';

export type Place = { municipality: string; prefecture: Prefecture };

/** A town as a reader of `locale` writes it: 熊本県球磨村 in Japanese or Chinese, "球磨村, Kumamoto" otherwise. */
export const placeName = (place: Place, locale: string) => {
  const prefecture = prefectureName(place.prefecture, locale);

  return prefecture === place.prefecture
    ? place.prefecture + place.municipality
    : `${place.municipality}, ${prefecture}`;
};

// 0.01° ≈ 1 km: GSI never sees an exact position, and neighbours share one cache entry.
export const roundKm = ({ lat, lng }: LatLng): LatLng => ({
  lat: round(lat, 2),
  lng: round(lng, 2),
});

export const inJapanRange = ({ lat, lng }: LatLng) =>
  Number.isFinite(lat) &&
  Number.isFinite(lng) &&
  lat >= 20 &&
  lat <= 46 &&
  lng >= 122 &&
  lng <= 154;

// GSI's muniCd is the JIS municipality code; its first two digits are the prefecture (JIS X 0401).
export const prefectureOfMuni = (muniCd: string): Prefecture | null =>
  /^\d{4,5}$/.test(muniCd) ? prefectureOfJis(muniCd.padStart(5, '0').slice(0, 2)) : null;

// One line of GSI's muni.js: `GSI.MUNI_ARRAY["43513"] = '43,熊本県,43513,球磨村';` (keys drop the leading 0).
export const municipalityName = (table: string, muniCd: string): string | null => {
  const key = String(Number(muniCd));
  const line = table.match(new RegExp(`MUNI_ARRAY\\["${key}"\\] = '([^']*)'`))?.[1];
  const name = line?.split(',')[3];

  return name ? name.replaceAll(/[\s　]/g, '') : null;
};

const place = v.object({ municipality: v.string(), prefecture: v.picklist(PREFECTURES) });
const places = new Map<string, Promise<Place | null>>();

// One request per ~1 km cell per tab; the server caches the same cell for 30 days.
export const placeOf = (point: LatLng): Promise<Place | null> => {
  const { lat, lng } = roundKm(point);
  const key = `${lat},${lng}`;
  let hit = places.get(key);

  if (!hit) {
    // `v=2`: browsers hold an older 404 for a sea cell for 30 days under the URL without it.
    hit = fetch(`/api/geo/reverse?lat=${lat}&lng=${lng}&v=2`)
      .then(async (response) => {
        const parsed = v.safeParse(place, response.ok ? await response.json() : null);

        return parsed.success ? parsed.output : null;
      })
      .catch(() => {
        places.delete(key);

        return null;
      });
    places.set(key, hit);
  }

  return hit;
};
