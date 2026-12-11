import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { pushSubscription } from '../../../db/schema.ts';
import { DELETE, POST, postBody } from '../../../routes/api/push/subscribe.ts';
import { partialFake, testWallet } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));

// SAFETY: the handlers read the JSON body only; Void's context adds members they never touch here.
const app = new Hono()
  .post('/api/push/subscribe', partialFake<typeof POST, Handler>(POST))
  .delete('/api/push/subscribe', partialFake<typeof DELETE, Handler>(DELETE));

const ENDPOINT = 'https://fcm.googleapis.com/fcm/send/device-1';
const mine = testWallet(1).address;

const base64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/, '');

const pair = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, [
  'deriveBits',
]);
const keys = {
  auth: base64Url(new Uint8Array(16).fill(1)),
  p256dh: base64Url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
};

const send = (method: 'DELETE' | 'POST', body: Partial<v.InferInput<typeof postBody>>) =>
  app.request('/api/push/subscribe', {
    body: JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
    method,
  });

const stored = () =>
  db
    .select({
      accounts: pushSubscription.accounts,
      alerts: pushSubscription.alerts,
      prefectures: pushSubscription.prefectures,
      remindAmount: pushSubscription.remindAmount,
      remindDay: pushSubscription.remindDay,
    })
    .from(pushSubscription);

beforeEach(() => {
  clearTables('push_subscription');
});

test('a subscription is stored with its prefectures and accounts', async () => {
  const res = await send('POST', {
    accounts: [mine, mine],
    endpoint: ENDPOINT,
    keys,
    prefectures: ['熊本県'],
  });

  expect(res.status).toBe(204);
  expect(await stored()).toEqual([
    expect.objectContaining({ accounts: `|${mine}|`, alerts: true, prefectures: '|熊本県|' }),
  ]);
});

test('a save from /news keeps the monthly reminder and the alerts choice', async () => {
  await send('POST', {
    alerts: false,
    endpoint: ENDPOINT,
    keys,
    prefectures: [],
    reminder: { amount: '10', boxes: ['mashiki-shelter'], day: 5 },
  });

  await send('POST', { endpoint: ENDPOINT, keys, prefectures: ['東京都'] });

  expect(await stored()).toEqual([
    expect.objectContaining({ alerts: false, remindAmount: '10', remindDay: 5 }),
  ]);
});

test('omitting accounts keeps the addresses already watched instead of wiping them', async () => {
  await send('POST', {
    accounts: [mine],
    endpoint: ENDPOINT,
    keys,
    prefectures: [],
  });

  await send('POST', { endpoint: ENDPOINT, keys, prefectures: ['東京都'] });

  expect((await stored())[0]?.accounts).toBe(`|${mine}|`);
});

test('a key that is not a point on P-256 is refused and nothing is stored', async () => {
  const res = await send('POST', {
    endpoint: ENDPOINT,
    keys: { ...keys, p256dh: base64Url(new Uint8Array([4, ...new Uint8Array(64).fill(7)])) },
    prefectures: [],
  });

  expect(res.status).toBe(400);
  expect(await stored()).toEqual([]);
});

test('an endpoint outside the push services is refused', async () => {
  const res = await send('POST', {
    endpoint: 'https://evil.example/push',
    keys,
    prefectures: [],
  });

  expect(res.status).toBe(400);
  expect(await stored()).toEqual([]);
});

test('knowing the endpoint is enough to delete it', async () => {
  await send('POST', { endpoint: ENDPOINT, keys, prefectures: [] });

  await send('DELETE', { endpoint: ENDPOINT });

  expect(await stored()).toEqual([]);
});
