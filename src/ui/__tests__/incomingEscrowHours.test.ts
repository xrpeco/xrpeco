import { expect, test } from 'vite-plus/test';
import { hoursLeft } from '../IncomingEscrows.tsx';

const now = Date.parse('2026-12-10T09:00:00Z');
const at = (hours: number) => new Date(now + hours * 60 * 60 * 1000);

test('a deadline under a day away shows the hours left, rounded up', () => {
  expect(hoursLeft(at(5.2), now)).toBe(6);
  expect(hoursLeft(at(0.1), now)).toBe(1);
  expect(hoursLeft(at(23.9), now)).toBe(24);
});

test('a deadline a day or more away, or already passed, shows no countdown', () => {
  expect(hoursLeft(at(24), now)).toBeNull();
  expect(hoursLeft(at(-1), now)).toBeNull();
});
