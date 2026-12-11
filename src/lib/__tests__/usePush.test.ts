import { expect, test } from 'vite-plus/test';
import { sameServerKey } from '../usePush.ts';

test('sameServerKey: a subscription made under an older VAPID key does not match', () => {
  const current = 'BAEC';
  const old = 'BAED';

  expect(sameServerKey(new Uint8Array([4, 1, 2]).buffer, current)).toBe(true);
  expect(sameServerKey(new Uint8Array([4, 1, 2]).buffer, old)).toBe(false);
  expect(sameServerKey(null, current)).toBe(false);
});
