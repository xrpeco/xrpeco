import { expect, test } from 'vite-plus/test';
import {
  campaignFormBlocked,
  deadlineTimestamp,
  goalAboveMax,
  maxDeadlineDate,
  roundCoordinate,
} from '../createForm.ts';

const open = {
  title: 'Water',
  kind: 'RELIEF' as const,
  prefecture: '',
  goal: '',
  goalDrops: null,
  url: '',
  pending: false,
  online: true,
};

test('coordinates round to three decimals, about 100 m', () => {
  expect(roundCoordinate(32.78912)).toBe(32.789);
  expect(roundCoordinate(-0.0004)).toBe(-0);
});

test('a deadline is the last second of its local day', () => {
  const end = new Date(deadlineTimestamp('2030-06-01'));

  expect(end.getFullYear()).toBe(2030);
  expect(end.getMonth()).toBe(5);
  expect(end.getDate()).toBe(1);
  expect(end.getHours()).toBe(23);
  expect(end.getMinutes()).toBe(59);
});

test('the latest allowed deadline stays inside three years from now', () => {
  const now = new Date(2026, 0, 15, 12).getTime();

  expect(maxDeadlineDate(now)).toBe('2029-01-13');
});

test('a goal above the maximum blocks the form only when it is a number', () => {
  expect(goalAboveMax(1_000_000_000_000_001n)).toBe(true);
  expect(goalAboveMax(1_000_000_000_000_000n)).toBe(false);
  expect(goalAboveMax(null)).toBe(false);
});

test('the form is blocked for each missing requirement', () => {
  expect(campaignFormBlocked(open)).toBe(false);
  expect(campaignFormBlocked({ ...open, title: '  ' })).toBe(true);
  expect(campaignFormBlocked({ ...open, kind: 'SONAE' })).toBe(true);
  expect(campaignFormBlocked({ ...open, goal: '5', goalDrops: null })).toBe(true);
  expect(campaignFormBlocked({ ...open, url: 'http://x' })).toBe(true);
  expect(campaignFormBlocked({ ...open, online: false })).toBe(true);
  expect(campaignFormBlocked({ ...open, pending: true })).toBe(true);
});
