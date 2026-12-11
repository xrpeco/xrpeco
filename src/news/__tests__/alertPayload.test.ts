import { expect, test } from 'vite-plus/test';
import { readAlert } from '../alertPayload.ts';

const payload = (url: string) => JSON.stringify({ body: 'b', tag: 't', title: 'T', url });

test('a same-site path is kept as the notification target', () => {
  expect(readAlert(payload('/news?pref=%E6%9D%B1%E4%BA%AC%E9%83%BD')).url).toBe(
    '/news?pref=%E6%9D%B1%E4%BA%AC%E9%83%BD',
  );
  expect(readAlert(payload('/call/abc')).url).toBe('/call/abc');
});

// A browser reads `//host` as another site, so a tap must never open it. The full hostile-URL table is in
// src/user/__tests__/auth.test.ts, against the same SAME_SITE_PATH rule.
test('a notification cannot point at another site', () => {
  expect(readAlert(payload('//evil.example')).url).toBe('/news');
});

test('an unreadable payload falls back to the default notification shape', () => {
  expect(readAlert('not json')).toEqual(readAlert('{}'));
  expect(readAlert('not json')).toMatchObject({ kind: 'alert', tag: 'news', url: '/news' });
});
