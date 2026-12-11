import type { Prefecture } from '../lib/prefectures.ts';

export type LatLng = { lat: number; lng: number };

// Prefectural government offices: where `?pref=` centres the map and where a prefecture's funds are pinned.
export const PREFECTURE_CENTERS: Record<Prefecture, LatLng> = {
  北海道: { lat: 43.0642, lng: 141.3469 },
  青森県: { lat: 40.8244, lng: 140.74 },
  岩手県: { lat: 39.7036, lng: 141.1527 },
  宮城県: { lat: 38.2688, lng: 140.8721 },
  秋田県: { lat: 39.7186, lng: 140.1024 },
  山形県: { lat: 38.2404, lng: 140.3633 },
  福島県: { lat: 37.75, lng: 140.4678 },
  茨城県: { lat: 36.3418, lng: 140.4468 },
  栃木県: { lat: 36.5657, lng: 139.8836 },
  群馬県: { lat: 36.3911, lng: 139.0608 },
  埼玉県: { lat: 35.8569, lng: 139.6489 },
  千葉県: { lat: 35.6047, lng: 140.1233 },
  東京都: { lat: 35.6895, lng: 139.6917 },
  神奈川県: { lat: 35.4478, lng: 139.6425 },
  新潟県: { lat: 37.9026, lng: 139.0236 },
  富山県: { lat: 36.6953, lng: 137.2113 },
  石川県: { lat: 36.5944, lng: 136.6256 },
  福井県: { lat: 36.0652, lng: 136.2216 },
  山梨県: { lat: 35.6642, lng: 138.5684 },
  長野県: { lat: 36.6513, lng: 138.181 },
  岐阜県: { lat: 35.3912, lng: 136.7223 },
  静岡県: { lat: 34.9769, lng: 138.3831 },
  愛知県: { lat: 35.1802, lng: 136.9066 },
  三重県: { lat: 34.7303, lng: 136.5086 },
  滋賀県: { lat: 35.0045, lng: 135.8686 },
  京都府: { lat: 35.0214, lng: 135.7556 },
  大阪府: { lat: 34.6863, lng: 135.52 },
  兵庫県: { lat: 34.6913, lng: 135.183 },
  奈良県: { lat: 34.6853, lng: 135.8327 },
  和歌山県: { lat: 34.226, lng: 135.1675 },
  鳥取県: { lat: 35.5036, lng: 134.2383 },
  島根県: { lat: 35.4723, lng: 133.0505 },
  岡山県: { lat: 34.6618, lng: 133.9344 },
  広島県: { lat: 34.3966, lng: 132.4596 },
  山口県: { lat: 34.1859, lng: 131.4714 },
  徳島県: { lat: 34.0658, lng: 134.5593 },
  香川県: { lat: 34.3401, lng: 134.0434 },
  愛媛県: { lat: 33.8416, lng: 132.7657 },
  高知県: { lat: 33.5597, lng: 133.5311 },
  福岡県: { lat: 33.6064, lng: 130.4181 },
  佐賀県: { lat: 33.2494, lng: 130.2988 },
  長崎県: { lat: 32.7448, lng: 129.8737 },
  熊本県: { lat: 32.7898, lng: 130.7417 },
  大分県: { lat: 33.2382, lng: 131.6126 },
  宮崎県: { lat: 31.9111, lng: 131.4239 },
  鹿児島県: { lat: 31.5602, lng: 130.5581 },
  沖縄県: { lat: 26.2124, lng: 127.6809 },
};

export type Shelter = LatLng & { a: string; h: Array<number>; n: string };

// GSI shelter layer ids (skhb01..08), in the order the hazard picker shows them.
export const HAZARDS = [
  { id: 4, key: 'earthquake' },
  { id: 5, key: 'tsunami' },
  { id: 1, key: 'flood' },
  { id: 2, key: 'landslide' },
  { id: 6, key: 'fire' },
  { id: 3, key: 'stormSurge' },
  { id: 7, key: 'inlandFlood' },
  { id: 8, key: 'volcano' },
] as const;

export type Hazard = (typeof HAZARDS)[number];

/**
 * The shelter layer for an alert: GSI designates shelters per hazard, and an earthquake shelter can sit inside a
 * tsunami or flood zone. A JMA weather warning (VPWW53) names its hazard only in its text, and its kinds include the
 * 土砂災害 levels (src/disaster/disaster.ts): 高潮 is storm surge, 土砂 landslide, the rest (大雨, 洪水) flood.
 */
export const hazardForAlert = ({
  kind,
  summary,
  title,
}: {
  kind: string;
  summary: string;
  title: string;
}): Hazard['id'] => {
  switch (kind) {
    case 'tsunami':
      return 5;
    case 'landslide':
      return 2;
    case 'rain':
      return 1;
    case 'volcano':
      return 8;
    case 'weather': {
      const text = title + summary;

      return text.includes('高潮') ? 3 : text.includes('土砂') ? 2 : 1;
    }
    default:
      return 4;
  }
};

/**
 * The shelter layer for disaster mode's alerts (newest first): a tsunami warning in force outranks a newer quake or
 * aftershock, whose earthquake shelters may stand inside the tsunami zone.
 */
export const hazardForAlerts = (
  alerts: ReadonlyArray<{ kind: string; summary: string; title: string }>,
): Hazard['id'] => {
  const alert = alerts.find(({ kind }) => kind === 'tsunami') ?? alerts[0];

  return alert ? hazardForAlert(alert) : 4;
};

// GSI publishes shelter tiles at this zoom only.
export const SHELTER_ZOOM = 10;

const EARTH_RADIUS_KM = 6371;
const EQUATOR_KM = 40_075.017;
const rad = (degrees: number) => (degrees * Math.PI) / 180;

const tileFraction = ({ lat, lng }: LatLng, zoom: number) => {
  const scale = 2 ** zoom;
  const y = (1 - Math.asinh(Math.tan(rad(lat))) / Math.PI) / 2;

  return { x: ((lng + 180) / 360) * scale, y: y * scale };
};

// The center's tile plus, per axis, the nearer neighbour when the radius crosses into it: at most 2 × 2.
export const tilesAround = (lat: number, lng: number, radiusKm: number) => {
  const { x, y } = tileFraction({ lat, lng }, SHELTER_ZOOM);
  const radius = radiusKm / ((EQUATOR_KM * Math.cos(rad(lat))) / 2 ** SHELTER_ZOOM);

  const axis = (value: number) => {
    const tile = Math.floor(value);
    const offset = value - tile;
    const toward = offset < 0.5 ? -1 : 1;
    const edge = offset < 0.5 ? offset : 1 - offset;

    return edge < radius ? [tile, tile + toward] : [tile];
  };

  return axis(x).flatMap((tileX) => axis(y).map((tileY) => ({ x: tileX, y: tileY })));
};

export const distanceKm = (from: LatLng, to: LatLng) => {
  const dLat = rad(to.lat - from.lat);
  const dLng = rad(to.lng - from.lng);

  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(from.lat)) * Math.cos(rad(to.lat)) * Math.sin(dLng / 2) ** 2;

  return 2 * EARTH_RADIUS_KM * Math.asin(Math.sqrt(h));
};

export const round = (value: number, decimals: number) => {
  const scale = 10 ** decimals;

  return Math.round(value * scale) / scale;
};

export const nearest = <T extends LatLng>(shelters: ReadonlyArray<T>, point: LatLng, n: number) =>
  shelters
    .map((shelter) => ({ ...shelter, km: distanceKm(point, shelter) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, n);
