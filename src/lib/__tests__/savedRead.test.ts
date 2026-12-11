import { expect, test, vi } from 'vite-plus/test';
import { savedAt } from '../savedRead.ts';

const DATE = 'Sun, 29 Nov 2026 05:12:54 GMT';
const answer = (headers: Record<string, string>) => new Response('[]', { headers });

test('an answer from the network is not a saved copy', () => {
  vi.stubGlobal('navigator', { onLine: true });

  expect(savedAt(answer({ date: DATE }))).toBeNull();
});

test('the worker’s stamp says when its saved copy was fetched', () => {
  vi.stubGlobal('navigator', { onLine: true });

  expect(savedAt(answer({ date: 'Sun, 29 Nov 2026 09:00:00 GMT', 'x-saved-at': DATE }))).toBe(
    Date.parse(DATE),
  );
  expect(savedAt(answer({ 'x-saved-at': '' }))).toBeNull();
});

test('offline, an answer the browser reused from its own cache is a saved copy too', () => {
  vi.stubGlobal('navigator', { onLine: false });

  expect(savedAt(answer({ date: DATE }))).toBe(Date.parse(DATE));
});
