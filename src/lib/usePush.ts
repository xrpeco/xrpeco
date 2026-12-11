import { fbs } from 'fbtee';
import { useEffect, useState } from 'react';
import * as v from 'valibot';
import { fromBase64Url } from '../xrpl/hex.ts';
import { asPrefecture, type Prefecture } from './prefectures.ts';
import useTask from './useTask.ts';

// What this device subscribed to ([] prefectures = the whole country). The server keeps no account to read it back
// from, so it is kept here; a device subscribed before this was written shows as off until it subscribes again.
// `alerts` is false when the device only turned on the reminder; devices saved before it existed take alerts, as their
// server row does. `reminder` is the monthly give reminder (null = off; absent on devices saved before it existed).
type Reminder = { amount: string; boxes: Array<string>; day: number };

type PushChoice = {
  accounts: Array<string>;
  alerts: boolean;
  prefectures: Array<Prefecture>;
  reminder?: Reminder | null;
};

const PUSH_KEY = 'eco:news-push';

const prefectureList = v.pipe(
  v.array(v.string()),
  v.transform((names) => names.flatMap((name) => asPrefecture(name) || [])),
);

// Before accounts were added the key held only the prefecture array.
const stored = v.union([
  v.object({
    accounts: v.array(v.string()),
    alerts: v.optional(v.boolean(), true),
    prefectures: prefectureList,
    reminder: v.optional(
      v.nullable(v.object({ amount: v.string(), boxes: v.array(v.string()), day: v.number() })),
    ),
  }),
  v.pipe(
    prefectureList,
    v.transform((prefectures) => ({ accounts: [], alerts: true, prefectures })),
  ),
]);

const readChoice = (): PushChoice | null => {
  try {
    const parsed = v.safeParse(stored, JSON.parse(localStorage.getItem(PUSH_KEY) ?? 'null'));

    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
};

const writeChoice = (choice: PushChoice | null) => {
  try {
    if (choice) {
      localStorage.setItem(PUSH_KEY, JSON.stringify(choice));
    } else {
      localStorage.removeItem(PUSH_KEY);
    }
  } catch {
    // Storage unavailable: the subscription still works, the page just cannot show it.
  }
};

export const pushSupported = () =>
  typeof window !== 'undefined' &&
  'serviceWorker' in navigator &&
  'PushManager' in window &&
  'Notification' in window;

/** The one place a device subscribes to push, changes what it gets, or stops. */
export default function usePush(vapidPublicKey: string | null) {
  const [registration, setRegistration] = useState<ServiceWorkerRegistration | null>(null);
  const [choice, setChoice] = useState<PushChoice | null>(null);
  const { error, pending, run } = useTask();

  // The worker exists only in production builds and registers while the page hydrates; until it is ready the
  // controls stay disabled instead of waiting on a promise that may never settle.
  useEffect(() => {
    if (!pushSupported()) {
      return;
    }

    let active = true;

    void navigator.serviceWorker.ready.then(async (ready) => {
      const subscription = await ready.pushManager.getSubscription();

      if (active) {
        setRegistration(ready);
        setChoice(subscription ? readChoice() : null);
      }
    });

    return () => {
      active = false;
    };
  }, []);

  /** Subscribes, or updates what this device gets; fields left out keep their saved value. */
  const save = (change: Partial<PushChoice>) =>
    run(async () => {
      if (!registration || !vapidPublicKey) {
        return;
      }

      if ((await Notification.requestPermission()) !== 'granted') {
        throw new Error(
          fbs(
            'Notifications were not allowed. Allow them in your browser settings.',
            'Push: error after the user declined the browser notification prompt',
          ),
        );
      }

      const next: PushChoice = {
        accounts: change.accounts ?? choice?.accounts ?? [],
        alerts: change.alerts ?? choice?.alerts ?? false,
        prefectures: change.prefectures ?? choice?.prefectures ?? [],
        reminder: change.reminder === undefined ? choice?.reminder : change.reminder,
      };

      const current = await registration.pushManager.getSubscription();

      // A subscription made under a rotated VAPID key stays "on" here while nothing arrives, so it is replaced. The
      // server drops the old row once its push service answers 401 or 403.
      const existing =
        current && !sameServerKey(current.options.applicationServerKey, vapidPublicKey)
          ? await current.unsubscribe().then(() => null)
          : current;

      const subscription =
        existing ??
        (await registration.pushManager.subscribe({
          applicationServerKey: vapidPublicKey,
          userVisibleOnly: true,
        }));

      const response = await fetch('/api/push/subscribe', {
        body: JSON.stringify({ ...subscription.toJSON(), ...next }),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });

      if (!response.ok) {
        if (!existing) {
          await subscription.unsubscribe().catch(() => {});
        }

        throw new Error(
          fbs(
            'Could not register for notifications. Check the addresses and try again.',
            'Push: error when the server rejected the subscription',
          ),
        );
      }

      writeChoice(next);
      setChoice(next);
    });

  const stop = () =>
    run(async () => {
      const subscription = await registration?.pushManager.getSubscription();

      if (subscription) {
        await fetch('/api/push/subscribe', {
          body: JSON.stringify({ endpoint: subscription.endpoint }),
          headers: { 'content-type': 'application/json' },
          method: 'DELETE',
        });
        await subscription.unsubscribe();
      }

      writeChoice(null);
      setChoice(null);
    });

  return { choice, error, pending, ready: registration !== null, save, stop };
}

/** Whether a subscription was made under the current VAPID public key; one made under an old key gets nothing. */
export const sameServerKey = (applicationServerKey: ArrayBuffer | null, vapidPublicKey: string) => {
  if (!applicationServerKey) {
    return false;
  }

  const current = fromBase64Url(vapidPublicKey);
  const subscribed = new Uint8Array(applicationServerKey);

  return (
    current.length === subscribed.length &&
    current.every((byte, index) => byte === subscribed[index])
  );
};
