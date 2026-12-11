import { readFileSync } from 'node:fs';
import * as v from 'valibot';
import { expect, test } from 'vite-plus/test';
import { matchQuake, quakeHistory } from '../quake.ts';

const [fixture] = v.parse(
  quakeHistory,
  JSON.parse(readFileSync(new URL('./fixtures/p2p-551.json', import.meta.url), 'utf8')),
);

const event = (scale: number, issueType = 'DetailScale') => ({
  ...fixture,
  earthquake: { ...fixture?.earthquake, maxScale: scale },
  issue: { type: issueType },
  points: [
    { addr: '球磨村渡', pref: '熊本県', scale },
    { addr: '千代田区', pref: '東京都', scale: 10 },
  ],
});

const before = new Date('2026-11-20T00:00:00+09:00');

test('releases on 6弱 in the prefecture only', () => {
  expect(matchQuake(v.parse(quakeHistory, [event(55)]), '熊本県', before)).toEqual({
    note: '2026/11/21 12:17:00 熊本県天草・芦北地方 震度6弱',
  });
  expect(matchQuake(v.parse(quakeHistory, [event(55)]), '東京都', before)).toBeNull();
});

// 震度速報 is the first, regional word; the fund's release is final, so only the detailed report counts.
test('a preliminary intensity report does not release; the detailed one that follows does', () => {
  const prompt = event(55, 'ScalePrompt');

  expect(matchQuake(v.parse(quakeHistory, [prompt]), '熊本県', before)).toBeNull();
  expect(matchQuake(v.parse(quakeHistory, [prompt, event(55)]), '熊本県', before)).not.toBeNull();
});

test('5強 does not release', () => {
  expect(matchQuake(v.parse(quakeHistory, [event(50)]), '熊本県', before)).toBeNull();
});

test('a quake before the fund opened does not release it', () => {
  const after = new Date('2026-11-21T12:18:00+09:00');
  expect(matchQuake(v.parse(quakeHistory, [event(70)]), '熊本県', after)).toBeNull();
});

test('garbage returns null without hiding a real quake', () => {
  for (const json of [null, 'x', {}, [null, 1, { code: 551 }, { code: 551, points: [null] }]]) {
    expect(matchQuake(v.parse(quakeHistory, json), '熊本県', before)).toBeNull();
  }

  expect(
    matchQuake(v.parse(quakeHistory, [null, { code: 'x' }, event(60)]), '熊本県', before),
  ).toEqual({
    note: '2026/11/21 12:17:00 熊本県天草・芦北地方 震度6強',
  });
});
