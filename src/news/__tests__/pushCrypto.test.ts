import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { pushSubscription } from '../../../db/schema.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import { sendPushes } from '../push.ts';

vi.mock('void/db', () => import('../../test/voidDb.ts'));
vi.mock('void/env', () => ({ env: { VAPID_SUBJECT: 'mailto:ops@example.com' } }));
vi.mock('void/queues', () => ({ queues: {} }));

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');

const rawPublicKey = async (key: CryptoKey) =>
  new Uint8Array(await crypto.subtle.exportKey('raw', key));

beforeEach(() => {
  clearTables('push_subscription');
});

// Drives push.ts's real encryption and VAPID signing path instead of stubbing buildPushPayload: a stub would hide a
// VAPID key the server cannot import, which shows up only as a silent "sent: 0".
test('sendPushes encrypts the payload as aes128gcm with real P-256 keys before calling fetch', async () => {
  const vapidKeys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, [
    'sign',
    'verify',
  ])) as CryptoKeyPair;
  const vapidPrivate = await crypto.subtle.exportKey('jwk', vapidKeys.privateKey);

  expect(vapidPrivate.d).toBeTruthy();

  const subscriptionKeys = (await crypto.subtle.generateKey(
    { name: 'ECDH', namedCurve: 'P-256' },
    true,
    ['deriveBits'],
  )) as CryptoKeyPair;

  const donor = 'rDonorDonorDonorDonorDonorDonor1';
  const endpoint = 'https://fcm.googleapis.com/fcm/send/subscription';

  await db.insert(pushSubscription).values({
    accounts: `|${donor}|`,
    auth: base64url(crypto.getRandomValues(new Uint8Array(16))),
    createdAt: 0,
    endpoint,
    p256dh: base64url(await rawPublicKey(subscriptionKeys.publicKey)),
    prefectures: '',
  });

  const fetchSpy = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));

  vi.stubGlobal('fetch', fetchSpy);

  const result = await sendPushes(
    [
      {
        accounts: [donor],
        id: 'q1',
        prefectures: [],
        summary: '避難してください',
        title: '震度5弱',
      },
    ],
    {
      privateKey: vapidPrivate.d ?? '',
      publicKey: base64url(await rawPublicKey(vapidKeys.publicKey)),
      subject: 'mailto:ops@example.com',
    },
  );

  expect(result).toEqual({ gone: 0, sent: 1, subscribers: 1 });
  expect(fetchSpy).toHaveBeenCalledOnce();

  const [url, init] = fetchSpy.mock.calls[0]!;
  const headers = new Headers(init?.headers);

  expect(url).toBe(endpoint);
  expect(headers.get('content-encoding')).toBe('aes128gcm');
  expect(init?.body).toBeInstanceOf(Uint8Array);

  const body = ArrayBuffer.isView(init?.body)
    ? new Uint8Array(init.body.buffer, init.body.byteOffset, init.body.byteLength)
    : new Uint8Array();

  expect(body.byteLength).toBeGreaterThan(0);
  expect(Buffer.from(body).toString('utf8')).not.toContain('震度5弱');
});
