import { expect, test } from 'vite-plus/test';
import { activeAlerts } from '../disasterMode.ts';
import type { NewsEntry } from '../feeds.ts';

const NOW = Date.parse('2026-11-22T12:00:00+09:00');

const item = (overrides: Partial<NewsEntry>): NewsEntry => ({
  id: 'x',
  kind: 'quake',
  prefectures: ['熊本県'],
  publishedAt: NOW - 60_000,
  severity: 3,
  summary: '',
  title: '震度6弱 熊本県熊本',
  url: 'https://www.jma.go.jp/',
  ...overrides,
});

test('a critical quake in the chosen prefecture is active', () => {
  expect(activeAlerts([item({})], '熊本県', NOW)).toHaveLength(1);
});

test('another prefecture, or no prefecture chosen, stays calm', () => {
  expect(activeAlerts([item({})], '東京都', NOW)).toEqual([]);
  expect(activeAlerts([item({})], '', NOW)).toEqual([]);
});

test('warnings below critical stay calm', () => {
  expect(activeAlerts([item({ severity: 2 })], '熊本県', NOW)).toEqual([]);
});

test('a critical quake stays active for 24 hours, then the app calms down', () => {
  const day = 24 * 60 * 60 * 1000;

  expect(activeAlerts([item({ publishedAt: NOW - day })], '熊本県', NOW)).toHaveLength(1);
  expect(activeAlerts([item({ publishedAt: NOW - day - 1 })], '熊本県', NOW)).toEqual([]);
});

test('a tsunami warning counts everywhere, newest first', () => {
  const tsunami = item({ id: 't', kind: 'tsunami', prefectures: [], publishedAt: NOW });

  expect(activeAlerts([item({}), tsunami], '熊本県', NOW).map(({ id }) => id)).toEqual(['t', 'x']);
  expect(activeAlerts([tsunami], '', NOW)).toHaveLength(1);
});
