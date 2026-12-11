import type { buildPushPayload } from '@block65/webcrypto-web-push';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { pushSubscription } from '../../../db/schema.ts';
import newsPush from '../../../queues/news-push.ts';
import { inChunks } from '../../lib/d1.ts';
import { partialFake } from '../../test/fakes.ts';
import { clearTables, db } from '../../test/sqliteDb.ts';
import {
  PUSH_PAGE,
  type PushJob,
  type PushMessage,
  pushPage,
  sendPushes,
  startPushes,
  startReminders,
} from '../push.ts';

const { sent, send } = vi.hoisted(() => ({
  send: vi.fn<(job: PushJob) => Promise<void>>(),
  sent: new Array<string>(),
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env: { VAPID_SUBJECT: 'mailto:ops@example.com' } }));

vi.mock('void/queues', () => ({ queues: { 'news-push': { send } } }));

// The payload needs real P-256 keys; delivery is what these tests watch, so the request is a stand-in.
vi.mock('@block65/webcrypto-web-push', () => ({
  buildPushPayload: async (
    message: Parameters<typeof buildPushPayload>[0],
    subscription: Parameters<typeof buildPushPayload>[1],
  ) => {
    sent.push(String(message.data));

    return { body: subscription.endpoint, method: 'POST' };
  },
}));

// A real P-256 public key: delivery checks the key is on the curve before building a payload.
const KEY =
  'BEsorrrdkjRqIoaeRxzFBnaKPf2Js0iXJJFaJ2Y7MtCptniGNTYI7Xfxw-dQAE7NCmBxtBbVrbOviokPE6MbQLg';

const vapid = { privateKey: 'k', publicKey: 'p', subject: 'mailto:ops@example.com' };
const alert: PushMessage = { id: 'q1', prefectures: ['東京都'], summary: 's', title: 't' };
const news: PushJob = { after: '', items: [alert], kind: 'news' };

const endpoint = (n: number) => `https://fcm.googleapis.com/fcm/send/${String(n).padStart(4, '0')}`;

// D1 binds at most 100 parameters per statement; this row has eight, so ten per insert stays under it.
const subscribe = async (count: number, prefectures = '', remindDay: number | null = null) => {
  const rows = Array.from({ length: count }, (_, n) => ({
    auth: 'a',
    createdAt: 0,
    endpoint: endpoint(n),
    p256dh: KEY,
    prefectures,
    remindAmount: '5',
    remindBoxes: '|box1|',
    remindDay,
  }));

  for (const chunk of inChunks(rows, 10)) {
    await db.insert(pushSubscription).values(chunk);
  }
};

// Every page of a broadcast, in order, with the fetches each one made.
const walk = async (start: PushJob) => {
  const pages: Array<number> = [];
  let job: PushJob | null = start;

  while (job) {
    const before = fetchSpy.mock.calls.length;

    job = await pushPage(job, vapid);
    pages.push(fetchSpy.mock.calls.length - before);
  }

  return pages;
};

let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>;

beforeEach(() => {
  sent.length = 0;
  clearTables('push_subscription');
  send.mockReset();
  fetchSpy = vi.fn<typeof fetch>(async () => new Response(null, { status: 201 }));
  vi.stubGlobal('fetch', fetchSpy);
});

// 60 subscribers in one invocation is 60 fetches plus D1 calls: past the free plan's 50 subrequests, the rest of the
// fan-out failed silently while the alert was already marked sent.
test('a broadcast reaches every subscriber, one bounded page per invocation', async () => {
  await subscribe(60);

  expect(await walk(news)).toEqual([PUSH_PAGE, PUSH_PAGE, 10]);
});

test('an exact multiple of the page size ends on an empty page, not a missed subscriber', async () => {
  await subscribe(PUSH_PAGE);

  expect(await walk(news)).toEqual([PUSH_PAGE, 0]);
});

test('subscribers who do not want the alert are paged over without a push', async () => {
  await subscribe(30, '|大阪府|');

  expect(await walk(news)).toEqual([0, 0]);
});

test('a push service that fails for a whole page does not stop the next page', async () => {
  const logged = vi.spyOn(console, 'error').mockImplementation(() => {});

  await subscribe(40);
  let failures = PUSH_PAGE;
  fetchSpy.mockImplementation(async () => {
    if (failures-- > 0) {
      throw new Error('boom');
    }
    return new Response(null, { status: 201 });
  });

  expect(await walk(news)).toEqual([PUSH_PAGE, 15]);
  expect(logged).toHaveBeenCalledWith(expect.stringContaining('deliveries failed'));
});

test('startPushes queues the first page of the broadcast', async () => {
  await startPushes([alert]);

  expect(send).toHaveBeenCalledExactlyOnceWith(news);
});

const reminder = (day: number): PushJob => ({ after: '', day, kind: 'reminder' });

// The monthly reminder went to every due subscriber in one invocation, with the same subrequest ceiling.
test('the monthly reminder reaches every subscriber whose day it is, a page per invocation', async () => {
  await subscribe(40, '', 5);
  await db.insert(pushSubscription).values({
    auth: 'a',
    createdAt: 0,
    endpoint: 'https://fcm.googleapis.com/fcm/send/other',
    p256dh: KEY,
    prefectures: '',
    remindDay: 6,
  });

  expect(await walk(reminder(5))).toEqual([PUSH_PAGE, 15]);
  expect(sent).toHaveLength(40);
  // The wording is the translators'; what the reminder must carry is the box, the amount and where to sign.
  const page = JSON.parse(sent[0]);

  expect(page).toMatchObject({ tag: 'give-reminder', url: '/give?to=box1&amount=5' });
  expect(page.body).toContain('5 XRP');
});

// A device that turned on only the monthly reminder was stored as "whole country" and got every nationwide alert.
test('a device that only took the reminder gets its reminder and no alert', async () => {
  await db.insert(pushSubscription).values({
    alerts: false,
    auth: 'a',
    createdAt: 0,
    endpoint: endpoint(0),
    p256dh: KEY,
    prefectures: '',
    remindAmount: '5',
    remindBoxes: '|box1|',
    remindDay: 5,
  });

  expect(await walk(news)).toEqual([0]);
  expect(await walk(reminder(5))).toEqual([1]);
});

test('startReminders queues the first page of the reminder', async () => {
  await startReminders(5);

  expect(send).toHaveBeenCalledExactlyOnceWith(reminder(5));
});

type Consumer = Parameters<typeof newsPush>;

const consume = (ack: () => void, env: Partial<Record<string, string>>) =>
  newsPush(
    // SAFETY: the consumer reads `messages[].body` and `messages[].ack` only.
    partialFake<{ messages: Array<{ ack: () => void; body: PushJob }> }, Consumer[0]>({
      messages: [{ ack, body: news }],
    }),
    // SAFETY: the consumer reads the VAPID entries of `env` only.
    partialFake<Partial<Record<string, string>>, Consumer[1]>(env),
  );

test('the consumer delivers a page, then queues the next from where it stopped', async () => {
  await subscribe(30);
  const ack = vi.fn<() => void>();

  await consume(ack, { VAPID_PRIVATE_KEY: 'k', VAPID_PUBLIC_KEY: 'p' });

  expect(fetchSpy).toHaveBeenCalledTimes(PUSH_PAGE);
  expect(send).toHaveBeenCalledExactlyOnceWith({ ...news, after: endpoint(PUSH_PAGE - 1) });
  expect(ack).toHaveBeenCalledOnce();
});

test('without VAPID keys the consumer pushes nothing and ends the chain', async () => {
  await subscribe(5);
  const ack = vi.fn<() => void>();

  await consume(ack, {});

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(ack).toHaveBeenCalledOnce();
});

// Anyone can list any public address on any number of subscriptions, and a claim notice went to every one of them
// in one invocation: past the subrequest budget, the real subscriber of that donor could miss it.
test('an account notice reaches the earliest subscribers of that account, within one page', async () => {
  const donor = 'rDonorDonorDonorDonorDonorDonor1';
  const rows = Array.from({ length: 60 }, (_, n) => ({
    accounts: `|${donor}|`,
    auth: 'a',
    createdAt: n,
    endpoint: endpoint(n),
    p256dh: KEY,
    prefectures: '',
  }));

  for (const chunk of inChunks(rows, 10)) {
    await db.insert(pushSubscription).values(chunk);
  }

  await sendPushes(
    [{ accounts: [donor], id: 'c1', path: '/relief', prefectures: [], summary: 's', title: 't' }],
    vapid,
  );

  expect(fetchSpy.mock.calls.length).toBe(PUSH_PAGE);
  expect(fetchSpy.mock.calls.map(([url]) => String(url))).toContain(endpoint(0));
});

// A subscription whose key is off the curve fails before the push service answers, so no status ever dropped it and
// every broadcast paid for it again.
test('a subscription whose key cannot encrypt is dropped without a fetch', async () => {
  // 0x04 followed by 64 bytes of 0x07: the right shape, not a point on P-256.
  const offCurve =
    'BAcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc';
  await db.insert(pushSubscription).values({
    auth: 'a',
    createdAt: 0,
    endpoint: endpoint(0),
    p256dh: offCurve,
    prefectures: '',
  });

  await walk(news);

  expect(fetchSpy).not.toHaveBeenCalled();
  expect(await db.select().from(pushSubscription)).toEqual([]);
});
