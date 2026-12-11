import * as v from 'valibot';
import { SAME_SITE_PATH } from '../user/next.ts';

// Alerts from crons/_news.ts, safety notifications, and incoming calls. An unreadable payload still shows
// something, because Chromium revokes push permission from workers that receive pushes without showing a notification.
export const alertPayload = v.object({
  body: v.optional(v.string(), '新しいお知らせが届いています。'),
  kind: v.optional(v.picklist(['alert', 'call', 'anpi']), 'alert'),
  tag: v.optional(v.string(), 'news'),
  title: v.optional(v.string(), 'xrpeco 防災・安否通知'),
  // Same-site paths only: a notification must not open another site, and a browser reads `/\host` as one.
  url: v.optional(v.pipe(v.string(), v.regex(SAME_SITE_PATH)), '/news'),
});

export const readAlert = (text: string) => {
  try {
    const parsed = v.safeParse(alertPayload, JSON.parse(text));

    return parsed.success ? parsed.output : v.parse(alertPayload, {});
  } catch {
    return v.parse(alertPayload, {});
  }
};
