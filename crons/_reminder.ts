import * as v from 'valibot';
import { defineScheduled } from 'void';
import { startReminders, vapidEnv, vapidKeys } from '../src/news/push.ts';

// 00:00 UTC (crons/periodic.ts) is 9:00 in Japan: the monthly give reminder arrives at breakfast on the day the person
// chose.

const JST_OFFSET_MS = 9 * 3_600_000;

export const sendTodaysReminders = defineScheduled(async (_controller, runtimeEnv) => {
  // The scheduled bindings, not `void/env`, which reads secrets as unset inside a cron (src/news/push.ts vapidEnv).
  if (!vapidKeys(v.parse(vapidEnv, runtimeEnv))) {
    return;
  }

  const day = new Date(Date.now() + JST_OFFSET_MS).getUTCDate();

  // Queued, not sent here: queues/news-push.ts walks the subscribers a page per invocation. The reminder only opens
  // the basket; nothing is sent from the server.
  await startReminders(day);
});
