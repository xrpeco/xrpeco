import { expect, test } from 'vite-plus/test';
import {
  appendTemplateText,
  countAlerts,
  filterBoardPosts,
  freshPosts,
  hasMoreOlder,
} from '../boardFeed.ts';
import type { TrustLevel } from '../moderation.ts';

const post = (id: string, body: string, level: TrustLevel, prefecture: string | null = null) => ({
  address: 'rHb9CJAWyB4rj91VRWn96DkukG4bwdtyTh',
  body,
  id,
  level,
  prefecture,
});

const levelOf = (p: { level: TrustLevel }) => p.level;

test('trust filter keeps only the selected level group', () => {
  const posts = [
    post('a', 'water', 'unverified'),
    post('b', 'bridge', 'caution'),
    post('c', 'fire', 'flagged'),
  ];

  expect(filterBoardPosts(posts, levelOf, 'safe', '').map((p) => p.id)).toEqual(['a']);
  expect(filterBoardPosts(posts, levelOf, 'alert', '').map((p) => p.id)).toEqual(['b', 'c']);
  expect(filterBoardPosts(posts, levelOf, 'all', '')).toHaveLength(3);
});

test('search matches body, prefecture and address case-insensitively after trimming', () => {
  const posts = [
    post('a', 'Road closed', 'unverified'),
    post('b', 'Shelter open', 'unverified', 'Kumamoto'),
  ];

  expect(filterBoardPosts(posts, levelOf, 'all', '  ROAD ').map((p) => p.id)).toEqual(['a']);
  expect(filterBoardPosts(posts, levelOf, 'all', 'kumamoto').map((p) => p.id)).toEqual(['b']);
  expect(filterBoardPosts(posts, levelOf, 'all', 'rhb9')).toHaveLength(2);
});

test('countAlerts counts caution and flagged levels only', () => {
  expect(countAlerts(['unverified', 'caution', 'flagged', 'caution'])).toBe(3);
});

test('freshPosts drops posts already shown and keeps page order', () => {
  const shown = [{ id: 'a' }, { id: 'b' }];
  const page = [{ id: 'b' }, { id: 'c' }, { id: 'd' }];

  expect(freshPosts(shown, page)).toEqual([{ id: 'c' }, { id: 'd' }]);
});

test('hasMoreOlder needs fresh posts and a full server page', () => {
  expect(hasMoreOlder(0, 50, 50)).toBe(false);
  expect(hasMoreOlder(3, 49, 50)).toBe(false);
  expect(hasMoreOlder(3, 50, 50)).toBe(true);
});

test('appendTemplateText starts a new body when empty and adds a line otherwise', () => {
  expect(appendTemplateText('  ', 'water', 100)).toBe('water');
  expect(appendTemplateText('need food  \n', 'water', 100)).toBe('need food\nwater');
});

test('appendTemplateText caps the joined body at the limit', () => {
  expect(appendTemplateText('abc', 'defg', 5)).toBe('abc\nd');
});
