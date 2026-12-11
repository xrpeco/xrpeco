import { buildPushPayload } from '@block65/webcrypto-web-push';
import * as v from 'valibot';
import { and, asc, db, eq, gt, inArray, like, or } from 'void/db';
import { env } from 'void/env';
import { queues } from 'void/queues';
import { pushSubscription } from '../../db/schema.ts';
import { asBatch, D1_MAX_PARAMS, inChunks } from '../lib/d1.ts';
import { splitPrefectures, type NewsItem } from './feeds.ts';
import { reminderNotice } from './reminder.ts';

// Hosts of the push services browsers hand out. Anything else would make the cron POST to an arbitrary URL.
const PUSH_HOSTS = [
  'fcm.googleapis.com',
  '.push.services.mozilla.com',
  '.push.apple.com',
  '.notify.windows.com',
];

export const isPushEndpoint = (endpoint: string) => {
  const url = URL.parse(endpoint);

  return (
    url?.protocol === 'https:' &&
    url.port === '' &&
    PUSH_HOSTS.some((host) =>
      host.startsWith('.') ? url.hostname.endsWith(host) : url.hostname === host,
    )
  );
};

// '|r1|r2|' as stored in push_subscription.accounts.
export const joinAccounts = (accounts: ReadonlyArray<string>) =>
  accounts.length > 0 ? `|${accounts.join('|')}|` : '';

// A notice about given accounts reaches only subscribers who listed one of them, wherever they are.
// Otherwise whole-country items reach everyone and whole-country subscribers get every item.
export const wants = (
  subscriber: { accounts: string; prefectures: string },
  item: Pick<PushMessage, 'accounts' | 'prefectures'>,
) => {
  if (item.accounts) {
    return item.accounts.some((account) => subscriber.accounts.includes(`|${account}|`));
  }

  const mine = new Set(splitPrefectures(subscriber.prefectures));

  return (
    mine.size === 0 ||
    item.prefectures.length === 0 ||
    item.prefectures.some((prefecture) => mine.has(prefecture))
  );
};

type Vapid = { privateKey: string; publicKey: string; subject: string };

// A cron passes its scheduled bindings: inside a cron on Cloudflare, `void/env` read secrets as unset (crons/relief.ts).
export const vapidEnv = v.object({
  VAPID_PRIVATE_KEY: v.optional(v.string()),
  VAPID_PUBLIC_KEY: v.optional(v.string()),
  VAPID_SUBJECT: v.optional(v.string()),
});

// Null when the VAPID keys are not configured: alerts are still ingested, nothing is pushed.
export const vapidKeys = (values: v.InferOutput<typeof vapidEnv> = env): Vapid | null =>
  values.VAPID_PUBLIC_KEY && values.VAPID_PRIVATE_KEY
    ? {
        privateKey: values.VAPID_PRIVATE_KEY,
        publicKey: values.VAPID_PUBLIC_KEY,
        subject: values.VAPID_SUBJECT ?? env.VAPID_SUBJECT,
      }
    : null;

// What a push needs: a news item, or any other notice (`path` is where the tap lands; news items default to /news).
// `accounts` narrows it to subscribers who registered one of those public addresses.
export type PushMessage = Pick<NewsItem, 'id' | 'prefectures' | 'summary' | 'title'> & {
  accounts?: ReadonlyArray<string>;
  path?: string;
};

type Target = { auth: string; endpoint: string; p256dh: string };

// A made-up subscription is answered 400 (and a removed one 404 or 410): none of them can ever be delivered to.
export const isDead = (status: number) => status === 400 || status === 404 || status === 410;

// Push services answer a subscription made under other VAPID keys with 401 or 403 (FCM uses 403).
export const isVapidMismatch = (status: number) => status === 401 || status === 403;

/**
 * The rows to delete after a run. A 401 or 403 means the subscription belongs to other VAPID keys, or ours are wrong: it is
 * dropped only when something else was delivered in the same run, since if every answer is 401 the keys are the likelier
 * culprit and deleting would erase real subscribers.
 */
export const rowsToDrop = ({
  gone,
  sent,
  unauthorized,
}: {
  gone: ReadonlyArray<string>;
  sent: number;
  unauthorized: ReadonlyArray<string>;
}) => (sent > 0 ? [...gone, ...unauthorized] : [...gone]);

// The raw bytes a base64url key stands for, or null when it is not base64.
const keyBytes = (key: string) => {
  try {
    return atob(key.replace(/=+$/, '').replaceAll('-', '+').replaceAll('_', '/'));
  } catch {
    return null;
  }
};

/** The browser's P-256 public key: 65 bytes, an uncompressed point (0x04 first). Anything else cannot encrypt. */
export const isP256dhKey = (key: string) => {
  const bytes = keyBytes(key);

  return bytes !== null && bytes.length === 65 && bytes.charCodeAt(0) === 4;
};

/** Whether a well-shaped key is a point on P-256 at all. One off the curve passes the shape check but cannot encrypt. */
export const isP256Point = async (key: string) => {
  const bytes = keyBytes(key);

  if (bytes === null || !isP256dhKey(key)) {
    return false;
  }

  try {
    await crypto.subtle.importKey(
      'raw',
      Uint8Array.from(bytes, (char) => char.charCodeAt(0)),
      { name: 'ECDH', namedCurve: 'P-256' },
      false,
      [],
    );

    return true;
  } catch {
    return false;
  }
};

/** The browser's 16-byte auth secret. */
export const isAuthSecret = (key: string) => keyBytes(key)?.length === 16;

// Sends each target its own payload (null = nothing for it) and drops subscriptions the push service refuses for
// good (see `rowsToDrop`). One failing endpoint never stops the others.
// The caller bounds `targets` to what one invocation can reach: a page (`pushPage`) or the few accounts a notice names.
const deliver = async <T extends Target>(
  targets: ReadonlyArray<T>,
  dataFor: (target: T) => string | null,
  vapid: Vapid,
) => {
  const gone: Array<string> = [];
  const unauthorized: Array<string> = [];
  let sent = 0;

  const settled = await Promise.allSettled(
    targets.map(async (target) => {
      const data = dataFor(target);

      if (data === null) {
        return;
      }

      const { auth, endpoint, p256dh } = target;

      // Fails before any status could drop it, on every run: a key that cannot encrypt ends the row now.
      if (!(await isP256Point(p256dh))) {
        gone.push(endpoint);

        return;
      }

      const payload = await buildPushPayload(
        { data, options: { ttl: 3600, urgency: 'high' } },
        { endpoint, expirationTime: null, keys: { auth, p256dh } },
        vapid,
      );

      const response = await fetch(endpoint, { ...payload, signal: AbortSignal.timeout(8000) });

      if (isDead(response.status)) {
        gone.push(endpoint);
      } else if (isVapidMismatch(response.status)) {
        unauthorized.push(endpoint);
      } else if (response.ok) {
        sent += 1;
      }
    }),
  );

  // A wrong VAPID key or a crypto failure otherwise ends as "sent: 0" with nothing to look at.
  const failed = settled.filter(({ status }) => status === 'rejected').length;

  if (failed > 0) {
    // eslint-disable-next-line no-console -- the only trace when a delivery fails before it has a status
    console.error(`push: ${failed} of ${targets.length} deliveries failed`);
  }

  const drop = rowsToDrop({ gone, sent, unauthorized });

  const deletes = asBatch(
    inChunks(drop, D1_MAX_PARAMS).map((part) =>
      db.delete(pushSubscription).where(inArray(pushSubscription.endpoint, part)),
    ),
  );

  if (deletes) {
    await db.batch(deletes);
  }

  return { gone: drop.length, sent, subscribers: targets.length };
};

// One notification per subscriber: the newest matching item, with a count of the rest.
const payloadFor =
  (items: ReadonlyArray<PushMessage>) =>
  ({ accounts, prefectures }: { accounts: string; prefectures: string }) => {
    const matching = items.filter((item) => wants({ accounts, prefectures }, item));
    const [first] = matching;

    return first
      ? JSON.stringify({
          body:
            matching.length > 1
              ? `${first.summary}（ほか${matching.length - 1}件）`
              : first.summary,
          tag: first.id,
          title: first.title,
          url:
            first.path ??
            (first.prefectures.length === 1
              ? `/news?pref=${encodeURIComponent(first.prefectures[0])}`
              : '/news'),
        })
      : null;
  };

const subscriberColumns = {
  accounts: pushSubscription.accounts,
  auth: pushSubscription.auth,
  endpoint: pushSubscription.endpoint,
  p256dh: pushSubscription.p256dh,
  prefectures: pushSubscription.prefectures,
  remindAmount: pushSubscription.remindAmount,
  remindBoxes: pushSubscription.remindBoxes,
};

// A notice that names accounts goes only to subscribers who listed one of them, in one invocation, so it is capped at
// one page. Anyone may list any public address on any number of rows; the earliest registrations go first, so rows
// added after an address became interesting cannot crowd out its real subscriber.
// A broadcast goes through `startPushes` or `startReminders` instead, which page through the queue.
export const sendPushes = async (items: ReadonlyArray<PushMessage>, vapid: Vapid) => {
  const accounts = items.flatMap((item) => item.accounts ?? []);

  if (accounts.length === 0) {
    return { gone: 0, sent: 0, subscribers: 0 };
  }

  return deliver(
    await db
      .select(subscriberColumns)
      .from(pushSubscription)
      .where(
        and(
          eq(pushSubscription.alerts, true),
          or(...accounts.map((account) => like(pushSubscription.accounts, `%|${account}|%`))),
        ),
      )
      .orderBy(asc(pushSubscription.createdAt), asc(pushSubscription.endpoint))
      .limit(PUSH_PAGE),
    payloadFor(items),
    vapid,
  );
};

// A Workers invocation has a subrequest budget (50 on the free plan, counting D1 and fetch), so a broadcast is cut
// into pages of this many subscribers, one queue message and one invocation each.
export const PUSH_PAGE = 25;

/**
 * One page of a broadcast, and the last endpoint already handled ('' for the first page): alerts for everyone who
 * takes them and wants the item, or the monthly give reminder for the subscribers whose day it is.
 */
export type PushJob =
  | { after: string; items: Array<PushMessage>; kind: 'news' }
  | { after: string; day: number; kind: 'reminder' };

const queue = () => queues['news-push'];

/** Hands an alert broadcast to the queue. The consumer (queues/news-push.ts) walks the subscribers page by page. */
export const startPushes = (items: Array<PushMessage>) =>
  queue().send({ after: '', items, kind: 'news' });

/** Hands the monthly reminder for `day` (1 to 28) to the same queue. It only opens the basket; the person signs. */
export const startReminders = (day: number) => queue().send({ after: '', day, kind: 'reminder' });

/** Delivers one page, in endpoint order, and returns the job for the next page, or null after the last. */
export const pushPage = async (job: PushJob, vapid: Vapid): Promise<PushJob | null> => {
  const page = await db
    .select(subscriberColumns)
    .from(pushSubscription)
    .where(
      and(
        gt(pushSubscription.endpoint, job.after),
        job.kind === 'reminder'
          ? eq(pushSubscription.remindDay, job.day)
          : eq(pushSubscription.alerts, true),
      ),
    )
    .orderBy(asc(pushSubscription.endpoint))
    .limit(PUSH_PAGE);

  await deliver(
    page,
    job.kind === 'reminder'
      ? ({ remindAmount, remindBoxes }) =>
          JSON.stringify(reminderNotice({ amount: remindAmount, boxes: remindBoxes }))
      : payloadFor(job.items),
    vapid,
  );

  const last = page.at(-1);

  return page.length === PUSH_PAGE && last ? { ...job, after: last.endpoint } : null;
};
