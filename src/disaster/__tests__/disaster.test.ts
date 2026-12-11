import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { PREFECTURES } from '../../lib/prefectures.ts';
import {
  areaNames,
  geoHint,
  intensityLabel,
  jmaOffice,
  p2pHistory,
  warningDocuments,
  warningReport,
} from '../disaster.ts';
import warningSample from './fixtures/jma-warning-130000.json';
import quakeReports from './fixtures/p2p-551-reports.json';
import quakeSample from './fixtures/p2p-551.json';
import tsunamiSample from './fixtures/p2p-552.json';
import eewSample from './fixtures/p2p-556.json';

test('intensity codes read as JMA shindo labels', () => {
  expect([10, 20, 30, 40, 45, 46, 50, 55, 60, 70, -1].map(intensityLabel)).toEqual([
    '1',
    '2',
    '3',
    '4',
    '5弱',
    '5弱以上（推定）',
    '5強',
    '6弱',
    '6強',
    '7',
    '不明',
  ]);
});

test('geo hint keeps a prefecture only in Japan and rounds coordinates to ~10 km', () => {
  expect(
    geoHint({ countryCode: 'JP', latitude: '35.6895', longitude: '139.6917', regionCode: '13' }),
  ).toEqual({ lat: 35.7, lng: 139.7, prefecture: '東京都' });
  expect(
    geoHint({ countryCode: 'US', latitude: '37.77', longitude: '-122.42', regionCode: '13' }),
  ).toEqual({ lat: 37.8, lng: -122.4, prefecture: null });
  expect(geoHint({})).toEqual({ lat: null, lng: null, prefecture: null });
  expect(geoHint({ latitude: 'x', longitude: '' })).toEqual({
    lat: null,
    lng: null,
    prefecture: null,
  });
});

test('every prefecture has a JMA office; split regions use the capital office', () => {
  expect(jmaOffice('東京都')).toBe('130000');
  expect(jmaOffice('青森県')).toBe('020000');
  expect(jmaOffice('熊本県')).toBe('430000');
  expect(jmaOffice('北海道')).toBe('016000');
  expect(jmaOffice('鹿児島県')).toBe('460100');
  expect(jmaOffice('沖縄県')).toBe('471000');
  expect(new Set(PREFECTURES.map(jmaOffice)).size).toBe(47);
});

const TOKYO_AREAS = new Map([
  ['130010', '東京地方'],
  ['130020', '伊豆諸島北部'],
  ['130030', '伊豆諸島南部'],
  ['130040', '小笠原諸島'],
]);

test('JMA warning documents group the active warnings by kind, severest first', () => {
  const report = warningReport(v.parse(warningDocuments, warningSample), TOKYO_AREAS);

  expect(report.warnings).toEqual([
    { areas: ['伊豆諸島北部', '伊豆諸島南部'], fresh: false, level: 20, name: '強風注意報' },
    { areas: ['伊豆諸島北部', '伊豆諸島南部'], fresh: false, level: 20, name: '波浪注意報' },
    { areas: ['伊豆諸島南部'], fresh: true, level: 20, name: '雷注意報' },
    { areas: ['伊豆諸島南部'], fresh: false, level: 20, name: '乾燥注意報' },
  ]);
  expect(report.reportedAt).toBe('2026-11-21T16:05:00+09:00');
  expect(report.headlines).toEqual([
    '伊豆諸島北部、伊豆諸島南部では、強風に注意してください。',
    '伊豆諸島北部、伊豆諸島南部では、高波に注意してください。',
    '伊豆諸島南部では、急な強い雨や落雷と、空気の乾燥した状態が続くため火の取り扱いに注意してください。',
  ]);
});

test('warning parsing drops malformed documents and areas one by one', () => {
  const doc = {
    headlineText: '',
    reportDatetime: '2026-11-21T10:00:00+09:00',
    warning: {
      class10Items: [
        null,
        { areaCode: '999999', kinds: [{ code: '03', status: '発表' }, { status: 1 }] },
        { areaCode: '130010', kinds: [{ code: '15', status: '解除' }] },
      ],
    },
  };

  expect(
    warningReport(v.parse(warningDocuments, [null, 'x', {}, doc]), TOKYO_AREAS).warnings,
  ).toEqual([{ areas: ['999999'], fresh: true, level: 30, name: '大雨警報' }]);
  expect(warningReport(v.parse(warningDocuments, {}), TOKYO_AREAS)).toEqual({
    headlines: [],
    reportedAt: null,
    warnings: [],
  });
});

test('special warnings sort above danger warnings above warnings above advisories', () => {
  const doc = {
    reportDatetime: '2026-11-21T10:00:00+09:00',
    warning: {
      class10Items: [
        { areaCode: '130010', kinds: [{ code: '10', status: '継続' }] },
        { areaCode: '130020', kinds: [{ code: '33', status: '発表' }] },
        { areaCode: '130030', kinds: [{ code: '03', status: '継続' }] },
        { areaCode: '130040', kinds: [{ code: '43', status: '発表' }] },
      ],
    },
  };

  expect(
    warningReport(v.parse(warningDocuments, [doc]), TOKYO_AREAS).warnings.map(({ name }) => name),
  ).toEqual(['大雨特別警報', '大雨危険警報', '大雨警報', '大雨注意報']);
});

test('JMA area table reads to class10 names and survives garbage', () => {
  expect(
    v.parse(areaNames, { class10s: { '130010': { enName: 'Tokyo Region', name: '東京地方' } } }),
  ).toEqual(new Map([['130010', '東京地方']]));
  expect(v.parse(areaNames, null)).toEqual(new Map());
});

test('P2P history splits into quakes, tsunami forecasts and EEW', () => {
  const report = v.parse(p2pHistory, [
    ...eewSample,
    ...tsunamiSample,
    ...quakeSample,
    null,
    { code: 551 },
  ]);

  expect(report.quakes).toEqual([
    {
      depth: 10,
      hypocenter: '熊本県天草・芦北地方',
      lat: 32.3,
      lng: 130.5,
      magnitude: 3,
      maxScale: 20,
      prefectures: ['熊本県'],
      time: '2026/11/21 12:17:00',
      tsunami: 'None',
    },
  ]);
  expect(report.tsunamis).toEqual([
    { areas: [], cancelled: true, time: '2026/07/28 18:10:10' },
    {
      areas: [
        {
          firstHeight: '津波到達中と推測',
          grade: 'Watch',
          immediate: true,
          maxHeight: '１ｍ',
          name: '有明・八代海',
        },
      ],
      cancelled: false,
      time: '2026/07/28 16:29:13',
    },
  ]);
  expect(report.eews).toEqual([
    {
      cancelled: false,
      hypocenter: '熊本県天草・芦北地方',
      magnitude: 1,
      prefectures: ['熊本', '鹿児島'],
      time: '2026/11/19 02:22:30',
    },
  ]);
});

test('unknown magnitude and depth (-1) become null', () => {
  const report = v.parse(p2pHistory, [
    {
      code: 551,
      earthquake: {
        domesticTsunami: 'Checking',
        hypocenter: { depth: -1, magnitude: -1, name: '' },
        maxScale: -1,
        time: '2026/11/21 12:17:00',
      },
    },
  ]);

  expect(report.quakes).toEqual([
    {
      depth: null,
      hypocenter: null,
      lat: null,
      lng: null,
      magnitude: null,
      maxScale: -1,
      prefectures: [],
      time: '2026/11/21 12:17:00',
      tsunami: 'Checking',
    },
  ]);
});

// Live capture: one quake's DetailScale, Destination and ScalePrompt reports, newest first.
test('several reports of one quake merge into one row', () => {
  expect(v.parse(p2pHistory, quakeReports).quakes).toEqual([
    {
      depth: 10,
      hypocenter: '熊本県天草・芦北地方',
      lat: 32.3,
      lng: 130.4,
      magnitude: 3.9,
      maxScale: 30,
      prefectures: ['熊本県'],
      time: '2026/11/20 13:50:00',
      tsunami: 'None',
    },
  ]);
});
