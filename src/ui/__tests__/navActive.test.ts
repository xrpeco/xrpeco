import { expect, test } from 'vite-plus/test';
import { groupActive, isActive, navGroups } from '../nav.tsx';

const pillarOf = (pathname: string) =>
  navGroups.filter((group) => groupActive(group, pathname)).map((group) => group.href);

test('a nav item lights up on its own page and the pages below it, not on a longer name', () => {
  expect(isActive('/new', '/new')).toBe(true);
  expect(isActive('/new', '/news')).toBe(false);
  expect(isActive('/vouchers', '/vouchers/redeem')).toBe(true);
  expect(isActive('/c/', '/c/amakusa-meals')).toBe(true);
  expect(isActive('/', '/')).toBe(true);
  expect(isActive('/', '/news')).toBe(false);
});

test('each page lights up one pillar', () => {
  expect(pillarOf('/news')).toEqual(['/disaster']);
  expect(pillarOf('/new')).toEqual(['/#boxes']);
  expect(pillarOf('/anpi/rExample')).toEqual(['/anpi']);
});
