import { expect, test } from 'vite-plus/test';
import { renderPerOrigin } from '../renderCache.ts';

test('a document is rendered once per origin and the same value comes back', () => {
  const rendered: Array<string> = [];
  const cache = renderPerOrigin((origin) => {
    rendered.push(origin);

    return `${origin}/api/openapi.json`;
  });

  expect(cache('https://xrp.eco')).toBe('https://xrp.eco/api/openapi.json');
  expect(cache('https://xrp.eco')).toBe('https://xrp.eco/api/openapi.json');
  expect(cache('https://eco.preview.workers.dev')).toBe(
    'https://eco.preview.workers.dev/api/openapi.json',
  );
  expect(rendered).toEqual(['https://xrp.eco', 'https://eco.preview.workers.dev']);
});

test('the recency list keeps the newest origins and evicts the oldest', () => {
  const rendered: Array<string> = [];
  const cache = renderPerOrigin((origin) => {
    rendered.push(origin);

    return origin;
  }, 2);

  cache('a');
  cache('b');
  cache('a');
  cache('c');
  rendered.length = 0;

  // `a` was refreshed, so `b` is the one dropped.
  cache('a');
  expect(rendered).toEqual([]);
  cache('b');
  expect(rendered).toEqual(['b']);
});
