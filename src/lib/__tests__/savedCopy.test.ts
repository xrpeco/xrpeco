import { expect, test, vi } from 'vite-plus/test';
import { readSavedAt } from '../savedCopy.ts';

const savedPages = (entries: Record<string, string>) => {
  vi.stubGlobal('location', {
    href: 'https://old.example/c/amakusa?x=1',
    pathname: '/c/amakusa',
  });
  vi.stubGlobal('caches', {
    match: async (key: string) =>
      key in entries ? { headers: new Headers({ date: entries[key] }) } : undefined,
  });
};

test('the age is the server date on the saved copy, whichever way it was keyed', async () => {
  savedPages({ '/c/amakusa': 'Sat, 28 Nov 2026 09:00:00 GMT' });
  expect(await readSavedAt()).toBe(Date.parse('2026-11-28T09:00:00Z'));

  savedPages({ 'https://old.example/c/amakusa?x=1': 'Fri, 27 Nov 2026 12:00:00 GMT' });
  expect(await readSavedAt()).toBe(Date.parse('2026-11-27T12:00:00Z'));
});

test('without a saved copy, or without a usable date, no age is claimed', async () => {
  savedPages({});
  expect(await readSavedAt()).toBeNull();

  savedPages({ '/c/amakusa': 'not a date' });
  expect(await readSavedAt()).toBeNull();

  vi.stubGlobal('caches', undefined);
  expect(await readSavedAt()).toBeNull();
});
