import { expect, test } from 'vite-plus/test';
import { distanceKm, hazardForAlert, hazardForAlerts, nearest, tilesAround } from '../geo.ts';
import { inJapanRange, municipalityName, prefectureOfMuni, roundKm } from '../place.ts';

const tokyo = { lat: 35.681236, lng: 139.767125 };
const osaka = { lat: 34.702485, lng: 135.495951 };

// Great-circle Tokyo Station–Osaka Station is 403 km.
test('Tokyo to Osaka is about 403 km', () => {
  expect(Math.abs(distanceKm(tokyo, osaka) - 403)).toBeLessThanOrEqual(5);
  expect(distanceKm(tokyo, tokyo)).toBe(0);
});

test('nearest orders by distance and keeps n', () => {
  const shelters = [
    { lat: 34.7, lng: 135.5, n: 'Osaka' },
    { lat: 35.69, lng: 139.77, n: 'Near' },
    { lat: 35.8, lng: 139.9, n: 'Mid' },
  ];

  expect(nearest(shelters, tokyo, 2).map((shelter) => shelter.n)).toEqual(['Near', 'Mid']);
});

test('Tokyo Station is in zoom-10 shelter tile 909/403, plus at most 3 neighbours', () => {
  expect(tilesAround(tokyo.lat, tokyo.lng, 0)).toEqual([{ x: 909, y: 403 }]);

  for (const radius of [1, 5, 20, 100]) {
    const tiles = tilesAround(tokyo.lat, tokyo.lng, radius);

    expect(tiles.length).toBeLessThanOrEqual(4);
    expect(tiles).toContainEqual({ x: 909, y: 403 });
  }

  expect(tilesAround(tokyo.lat, tokyo.lng, 100)).toHaveLength(4);
});

test('roundKm snaps to 0.01° cells', () => {
  expect(roundKm({ lat: 32.80449, lng: 130.70551 })).toEqual({ lat: 32.8, lng: 130.71 });
  expect(roundKm({ lat: 32.796, lng: 130.696 })).toEqual({ lat: 32.8, lng: 130.7 });
});

test('inJapanRange rejects junk and far-away points', () => {
  expect(inJapanRange({ lat: 32.8, lng: 130.7 })).toBe(true);
  // Yonaguni, Minamitorishima and Cape Soya: the far corners of Japan stay in range.
  expect(inJapanRange({ lat: 24.4676, lng: 123.0049 })).toBe(true);
  expect(inJapanRange({ lat: 24.2867, lng: 153.9807 })).toBe(true);
  expect(inJapanRange({ lat: 45.5229, lng: 141.9365 })).toBe(true);
  expect(inJapanRange({ lat: 0, lng: 0 })).toBe(false);
  expect(inJapanRange({ lat: 91, lng: 130 })).toBe(false);
  expect(inJapanRange({ lat: Number.NaN, lng: 130 })).toBe(false);
});

test('muniCd maps to its prefecture by the first two JIS digits', () => {
  expect(prefectureOfMuni('43513')).toBe('熊本県');
  expect(prefectureOfMuni('01101')).toBe('北海道');
  expect(prefectureOfMuni('1101')).toBe('北海道');
  expect(prefectureOfMuni('47201')).toBe('沖縄県');
  expect(prefectureOfMuni('48001')).toBeNull();
  expect(prefectureOfMuni('')).toBeNull();
});

test('municipalityName reads GSI muni.js lines', () => {
  const table = [
    `GSI.MUNI_ARRAY["1101"] = '1,北海道,1101,札幌市　中央区';`,
    `GSI.MUNI_ARRAY["43513"] = '43,熊本県,43513,球磨村';`,
  ].join('\n');

  expect(municipalityName(table, '43513')).toBe('球磨村');
  expect(municipalityName(table, '01101')).toBe('札幌市中央区');
  expect(municipalityName(table, '13101')).toBeNull();
});

const alert = (kind: string, title = '', summary = '') => hazardForAlert({ kind, summary, title });

test('an alert opens the shelter layer for its hazard, not always the earthquake one', () => {
  expect(alert('tsunami', '大津波警報')).toBe(5);
  expect(alert('weather', '大雨特別警報')).toBe(1);
  expect(alert('weather', '気象特別警報', '高潮特別警報を発表')).toBe(3);
  expect(alert('landslide')).toBe(2);
  expect(alert('weather', 'レベル５土砂災害特別警報')).toBe(2);
  expect(alert('rain')).toBe(1);
  expect(alert('volcano')).toBe(8);
  expect(alert('quake', '震度6強')).toBe(4);
});

test('a tsunami warning in force keeps its layer when a newer quake arrives', () => {
  const quake = { kind: 'quake', summary: '', title: '震度5強' };
  const tsunami = { kind: 'tsunami', summary: '', title: '津波警報' };

  expect(hazardForAlerts([quake, tsunami])).toBe(5);
  expect(hazardForAlerts([quake])).toBe(4);
  expect(hazardForAlerts([])).toBe(4);
});
