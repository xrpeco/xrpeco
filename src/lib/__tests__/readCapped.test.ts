import { expect, test } from 'vite-plus/test';
import { readCapped } from '../readCapped.ts';

// The cap counts bytes, not characters: 判 is three bytes in UTF-8.
test('readCapped returns the body up to the byte limit and null once it is passed', async () => {
  expect(await readCapped(new Response('判子帳'), 64)).toBe('判子帳');
  expect(await readCapped(new Response('x'.repeat(64)), 64)).toBe('x'.repeat(64));
  expect(await readCapped(new Response('判'.repeat(22)), 64)).toBeNull();
  expect(
    await readCapped(new Response('ok', { headers: { 'content-length': '1000000' } }), 64),
  ).toBeNull();
});
