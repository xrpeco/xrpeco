import { expect, test } from 'vite-plus/test';
import type { DisasterReport, P2pReport, WarningReport } from '../disaster.ts';
import {
  activeTsunamiAreas,
  isStale,
  jmaWarningPage,
  levelClass,
  savedFor,
  tsunamiBadgeTone,
  withSaved,
} from '../reportView.ts';

const jmaData: WarningReport = { headlines: [], reportedAt: null, warnings: [] };
const p2pData: P2pReport = { eews: [], quakes: [], tsunamis: [] };

const report = (
  prefecture: DisasterReport['prefecture'],
  parts: Pick<DisasterReport, 'jma' | 'p2p'>,
): DisasterReport => ({
  campaigns: [],
  office: '130000',
  prefecture,
  ...parts,
});

test('a failed JMA fetch keeps the saved JMA copy only for the same prefecture', () => {
  const saved = report('東京都', {
    jma: { data: jmaData, fetchedAt: 1 },
    p2p: null,
  });
  const next = report('東京都', { jma: null, p2p: null });

  expect(withSaved(next, saved).jma).toEqual(saved.jma);
  expect(withSaved(report('大阪府', { jma: null, p2p: null }), saved).jma).toBeNull();
});

test('a failed P2P fetch keeps the saved P2P copy even for another prefecture', () => {
  const saved = report('東京都', { jma: null, p2p: { data: p2pData, fetchedAt: 1 } });
  const next = report('大阪府', { jma: null, p2p: null });

  expect(withSaved(next, saved).p2p).toEqual(saved.p2p);
});

test('a fresh result always wins over the saved copy', () => {
  const fresh = { data: p2pData, fetchedAt: 2 };
  const saved = report('東京都', { jma: null, p2p: { data: p2pData, fetchedAt: 1 } });

  expect(withSaved(report('東京都', { jma: null, p2p: fresh }), saved).p2p).toBe(fresh);
});

test('savedFor returns the saved report only for the chosen prefecture', () => {
  const saved = report('東京都', { jma: null, p2p: null });

  expect(savedFor(saved, '東京都')).toBe(saved);
  expect(savedFor(saved, '大阪府')).toBeNull();
  expect(savedFor(null, '東京都')).toBeNull();
});

test('a report is stale only after the 20 minute limit', () => {
  expect(isStale(0, 20 * 60_000)).toBe(false);
  expect(isStale(0, 20 * 60_000 + 1)).toBe(true);
});

test('warning level 30 is amber and 40 and above is red', () => {
  expect(levelClass(40)).toContain('badge-error');
  expect(levelClass(30)).toContain('badge-warning');
  expect(levelClass(30)).not.toContain('badge-soft');
  expect(levelClass(20)).toContain('badge-soft');
});

test('no office code opens the national JMA warning map', () => {
  expect(jmaWarningPage(undefined)).toBe('https://www.jma.go.jp/bosai/warning/');
  expect(jmaWarningPage('130000')).toContain('area_code=130000');
});

const watch = { firstHeight: null, grade: 'Watch', immediate: false, maxHeight: null, name: 'a' };

test('the newest tsunami bulletin decides which areas are in force', () => {
  const inForce = { areas: [watch], cancelled: false, time: 't' };
  const lifted = { areas: [], cancelled: true, time: 'u' };

  expect(activeTsunamiAreas([inForce, lifted]).map((area) => area.name)).toEqual(['a']);
  expect(activeTsunamiAreas([lifted, inForce])).toEqual([]);
  expect(activeTsunamiAreas([])).toEqual([]);
});

test('any tsunami above advisory makes the count red', () => {
  expect(tsunamiBadgeTone([{ grade: 'Watch' }])).toBe('badge-warning');
  expect(tsunamiBadgeTone([{ grade: 'Watch' }, { grade: 'Warning' }])).toBe('badge-error');
});
