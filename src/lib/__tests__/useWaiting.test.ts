import { expect, test } from 'vite-plus/test';
import { waitingHref } from '../useWaiting.ts';

const none = { anpi: 0, outgoing: 0, payments: 0, posts: 0, proxy: 0 };

// A payer whose QR closed too early re-shows it from /wallet; /receive has no "Show QR".
test('a payment this device signed leads to /wallet, a received one to /receive', () => {
  expect(waitingHref({ ...none, outgoing: 1, payments: 2, posts: 1 })).toBe('/wallet');
  expect(waitingHref({ ...none, payments: 1, posts: 1 })).toBe('/receive');
  expect(waitingHref({ ...none, posts: 1 })).toBe('/board');
});
