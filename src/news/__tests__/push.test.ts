import { expect, test } from 'vite-plus/test';
import { testWallet } from '../../test/fakes.ts';
import {
  isAuthSecret,
  isDead,
  isP256dhKey,
  isP256Point,
  isPushEndpoint,
  rowsToDrop,
  isVapidMismatch,
  wants,
} from '../push.ts';

test('isPushEndpoint accepts only known HTTPS browser push hosts', () => {
  expect(isPushEndpoint('https://fcm.googleapis.com/fcm/send/abc')).toBe(true);
  expect(isPushEndpoint('https://updates.push.services.mozilla.com/wpush/v2/abc')).toBe(true);
  expect(isPushEndpoint('https://web.push.apple.com/abc')).toBe(true);
  expect(isPushEndpoint('https://wns2-par02p.notify.windows.com/abc')).toBe(true);

  expect(isPushEndpoint('http://fcm.googleapis.com/fcm/send/abc')).toBe(false);
  expect(isPushEndpoint('https://evil-fcm.googleapis.com/abc')).toBe(false);
  expect(isPushEndpoint('https://fcm.googleapis.com.evil.example/abc')).toBe(false);
  expect(isPushEndpoint('https://127.0.0.1/push')).toBe(false);
  expect(isPushEndpoint('https://fcm.googleapis.com:8443/fcm/send/abc')).toBe(false);
  expect(isPushEndpoint('not-a-url')).toBe(false);
});

const mine = testWallet(1).address;
const sub = (prefectures: string, accounts = `|${mine}|`) => ({ accounts, prefectures });

test('wants matches whole-country alerts and matching prefectures', () => {
  expect(wants(sub(''), { prefectures: ['東京都'] })).toBe(true);
  expect(wants(sub('|東京都|'), { prefectures: [] })).toBe(true);
  expect(wants(sub('|東京都|'), { prefectures: ['東京都'] })).toBe(true);
  expect(wants(sub('|東京都|'), { prefectures: ['大阪府'] })).toBe(false);
});

test('a notice about an account reaches only subscribers who listed it, wherever they are', () => {
  const notice = { accounts: [mine], prefectures: [] };

  expect(wants(sub('|大阪府|'), notice)).toBe(true);
  expect(wants(sub('', `|${testWallet(2).address}|`), notice)).toBe(false);
  expect(wants(sub('', ''), notice)).toBe(false);
});

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

test('only what a browser really produces is taken as a subscription key', () => {
  const point = new Uint8Array(65).fill(7);
  point[0] = 4;

  expect(isP256dhKey(base64Url(point))).toBe(true);
  expect(isP256dhKey(base64Url(point.slice(0, 64)))).toBe(false);
  // A compressed or malformed point cannot encrypt a push.
  expect(isP256dhKey(base64Url(new Uint8Array(65).fill(7)))).toBe(false);
  expect(isP256dhKey('not base64 !')).toBe(false);
  expect(isAuthSecret(base64Url(new Uint8Array(16).fill(1)))).toBe(true);
  expect(isAuthSecret(base64Url(new Uint8Array(15).fill(1)))).toBe(false);
  expect(isAuthSecret('AAAA')).toBe(false);
});

// 0x04 and 65 bytes is only the shape: a key off the curve passed it, then failed every delivery before any status
// came back, so the row was never dropped.
test('a well-shaped key off the P-256 curve is not a usable subscription key; a browser one is', async () => {
  const offCurve = new Uint8Array(65).fill(7);
  offCurve[0] = 4;
  const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
    'deriveBits',
  ]);
  const real = new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey));

  expect(await isP256Point(base64Url(offCurve))).toBe(false);
  expect(await isP256Point(base64Url(real))).toBe(true);
});

test('a 400, 404 or 410 from the push service ends a subscription', () => {
  expect([400, 404, 410].every(isDead)).toBe(true);
  expect([200, 201, 401, 403, 429, 500].some(isDead)).toBe(false);
});

test('a 401 row goes only when another delivery worked, so a wrong VAPID key erases nobody', () => {
  const gone = ['a'];
  const unauthorized = ['b', 'c'];

  expect(rowsToDrop({ gone, sent: 3, unauthorized })).toEqual(['a', 'b', 'c']);
  expect(rowsToDrop({ gone, sent: 0, unauthorized })).toEqual(['a']);
});

test('a 403 is read as a VAPID key mismatch, like a 401', () => {
  expect([401, 403].every(isVapidMismatch)).toBe(true);
  expect([200, 404, 410, 429].some(isVapidMismatch)).toBe(false);
});
