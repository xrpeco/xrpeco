import * as v from 'valibot';
import { defineQueue } from 'void';
import { queues } from 'void/queues';
import { type PushJob, pushPage, vapidEnv, vapidKeys } from '../src/news/push.ts';

// Alert broadcasts and the monthly reminder share this queue. One page of subscribers per message and per
// invocation, so no run reaches the subrequest limit however many people subscribed. The last endpoint of a page
// rides in the next message, so a retry resumes where it stopped.
export const maxBatchSize = 1;
export const maxRetries = 5;
export const retryDelay = 30;

export default defineQueue<PushJob>(async (batch, env) => {
  const vapid = vapidKeys(v.parse(vapidEnv, env));

  for (const message of batch.messages) {
    if (vapid) {
      // One message at a time: each page already fans out to many pushes, within one invocation's subrequest budget.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const next = await pushPage(message.body, vapid);

      if (next) {
        await queues['news-push'].send(next);
      }
    }

    message.ack();
  }
});
