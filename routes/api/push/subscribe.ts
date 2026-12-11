import * as v from 'valibot';
import { defineHandler } from 'void';
import { db, eq } from 'void/db';
import { pushSubscription } from '../../../db/schema.ts';
import { CAMPAIGN_ID } from '../../../src/campaign/id.ts';
import { PREFECTURES } from '../../../src/lib/prefectures.ts';
import { joinPrefectures } from '../../../src/news/feeds.ts';
import {
  isAuthSecret,
  isP256dhKey,
  isP256Point,
  isPushEndpoint,
  joinAccounts,
} from '../../../src/news/push.ts';
import { joinBoxes, REMIND_BOXES_MAX } from '../../../src/news/reminder.ts';
import { classicAddress } from '../../../src/xrpl/schemas.ts';

// FCM, Mozilla and Apple endpoints are about 200 characters; Windows (WNS) ones run to a few hundred.
const endpoint = v.pipe(
  v.string(),
  v.maxLength(800),
  v.check(isPushEndpoint, 'Not a push service URL.'),
);

const key = v.pipe(v.string(), v.maxLength(200), v.regex(/^[\w-]+=*$/));

// No account: the endpoint is the secret. Knowing it is what lets a caller replace or delete it.
// `accounts` is optional: public addresses whose notices (a grant claimed from it, …) this device wants.
// `alerts` is whether it takes alerts and account notices at all (false for a device that only wants the reminder).
// `reminder` is the monthly give reminder: an object sets it, null clears it, left out keeps what is stored.
const reminderBody = v.object({
  // A reminder of 0 or an empty box list can never send, so it is refused instead of stored as a dead row.
  amount: v.pipe(
    v.string(),
    v.regex(/^\d{1,11}(\.\d{1,6})?$/),
    v.check((raw) => Number(raw) > 0, 'The reminder amount must be more than 0 XRP.'),
  ),
  boxes: v.pipe(v.array(CAMPAIGN_ID), v.minLength(1), v.maxLength(REMIND_BOXES_MAX)),
  day: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(28)),
});

export const postBody = v.object({
  accounts: v.optional(v.pipe(v.array(classicAddress), v.maxLength(10))),
  alerts: v.optional(v.boolean()),
  endpoint,
  // A browser's real keys: a made-up pair cannot encrypt, so it would only sit in the table as a dead row.
  keys: v.object({
    auth: v.pipe(key, v.check(isAuthSecret, 'Not a 16-byte auth secret.')),
    p256dh: v.pipe(key, v.check(isP256dhKey, 'Not a P-256 public key.')),
  }),
  prefectures: v.pipe(v.array(v.picklist(PREFECTURES)), v.maxLength(PREFECTURES.length)),
  reminder: v.optional(v.nullable(reminderBody)),
});

export const deleteBody = v.object({ endpoint });

export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  if (!(await isP256Point(body.keys.p256dh))) {
    return c.json({ error: 'Not a P-256 public key.' }, 400);
  }

  const row: Partial<typeof pushSubscription.$inferInsert> = {
    auth: body.keys.auth,
    p256dh: body.keys.p256dh,
    prefectures: joinPrefectures([...new Set(body.prefectures)]),
  };

  // Left out keeps what is stored: a save from one screen must not wipe the accounts another screen watches.
  if (body.accounts !== undefined) {
    row.accounts = joinAccounts([...new Set(body.accounts)]);
  }

  // Left out keeps what is stored, as `reminder` below; a new row takes alerts.
  if (body.alerts !== undefined) {
    row.alerts = body.alerts;
  }

  // Left out keeps what is stored (a save from /news must not wipe the reminder); null clears it.
  if (body.reminder !== undefined) {
    row.remindAmount = body.reminder?.amount ?? '';
    row.remindBoxes = joinBoxes([...new Set(body.reminder?.boxes)]);
    row.remindDay = body.reminder?.day ?? null;
  }

  await db
    .insert(pushSubscription)
    .values({
      auth: body.keys.auth,
      createdAt: Date.now(),
      endpoint: body.endpoint,
      p256dh: body.keys.p256dh,
      prefectures: '',
      ...row,
    })
    .onConflictDoUpdate({ set: row, target: pushSubscription.endpoint });

  return new Response(null, { status: 204 });
});

export const DELETE = defineHandler.withValidator({ body: deleteBody })(async (_c, { body }) => {
  await db.delete(pushSubscription).where(eq(pushSubscription.endpoint, body.endpoint));

  return new Response(null, { status: 204 });
});
