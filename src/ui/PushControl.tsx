import { fbs } from 'fbtee';
import { Bell, BellOff, BellRing } from 'lucide-react';
import { useState } from 'react';
import useHydrated from '../lib/useHydrated.ts';
import usePrefecture from '../lib/usePrefecture.ts';
import usePush from '../lib/usePush.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';
import Input from './Input.tsx';
import {
  addressesInvalid,
  devicePushState,
  parseAddresses,
  type PushState,
  resolvePushState,
} from './pushControlState.ts';

// Reads browser state, so it waits for hydration: the server cannot know it and a guess breaks hydration.
const readPushSupport = () => {
  const supported =
    'Notification' in window && 'serviceWorker' in navigator && 'PushManager' in window;
  // iOS Safari sets `navigator.standalone` (false in a tab); no other browser has it.
  const addToHomeScreen = 'standalone' in navigator && navigator.standalone !== true;
  return { addToHomeScreen, supported, permission: supported ? Notification.permission : null };
};

function PushStatus({ state }: { state: PushState }) {
  return (
    <span className="inline-flex items-center gap-1.5 font-medium">
      {state === 'subscribed' ? (
        <BellRing aria-hidden className="size-4 text-success" />
      ) : state === 'denied' || state === 'unsupported' || state === 'install' ? (
        <BellOff aria-hidden className="size-4 text-base-content/50" />
      ) : (
        <Bell aria-hidden className="size-4 text-primary" />
      )}
      {state === 'subscribed' ? (
        <fbt desc="Push: status when subscribed">Push notifications: on</fbt>
      ) : state === 'denied' ? (
        <fbt desc="Push: status when the browser blocks notifications">
          Push notifications: blocked by the browser
        </fbt>
      ) : state === 'install' ? (
        <fbt desc="Push: status on iPhone or iPad in a Safari tab, where push works only from the Home Screen">
          Push notifications: add xrpeco to your Home Screen (Share, then Add to Home Screen) and
          open it from there to get alerts
        </fbt>
      ) : state === 'unsupported' ? (
        <fbt desc="Push: status when the device or browser has no push support">
          Push notifications: not supported on this device or browser
        </fbt>
      ) : state === 'unconfigured' ? (
        <fbt desc="Push: status when the server has no VAPID key yet">
          Push notifications: waiting for the server key
        </fbt>
      ) : (
        <fbt desc="Push: status when not subscribed">Push notifications: off</fbt>
      )}
    </span>
  );
}

function AccountsField({
  accounts,
  invalid,
  onChange,
}: {
  accounts: string;
  invalid: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <label className="flex flex-col gap-1 text-xs">
      <span>
        <fbt desc="Push: label of the optional field for the user's own public XRPL addresses">
          Your public addresses (optional, separate several with spaces)
        </fbt>
      </span>
      <Input
        aria-invalid={invalid || undefined}
        aria-label={fbs(
          'Your public addresses (optional, separate several with spaces)',
          "Push: label of the optional field for the user's own public XRPL addresses",
        )}
        autoCapitalize="off"
        autoComplete="off"
        autoCorrect="off"
        className="font-mono input-sm"
        onChange={(event) => onChange(event.target.value)}
        placeholder="r…"
        spellCheck={false}
        value={accounts}
      />
      {invalid ? (
        <span className="text-error" role="alert">
          <fbt desc="Push: the public addresses field holds something that is not an address, or too many">
            Check the addresses: each must be a valid XRP Ledger address, and at most 10.
          </fbt>
        </span>
      ) : null}
    </label>
  );
}

function PushHint({ state }: { state: PushState }) {
  return (
    <p className="text-xs leading-relaxed text-base-content/70">
      {state === 'unconfigured' ? (
        <fbt desc="Push: hint while the server has no VAPID key">
          Once the server has a VAPID key, you get Japan Meteorological Agency emergency alerts and
          safety messages even with the app closed. For now they arrive live while this page is
          open.
        </fbt>
      ) : state === 'denied' ? (
        <fbt desc="Push: hint on how to unblock notifications">
          Change xrpeco notifications to Allow in your device or browser settings to turn them back
          on.
        </fbt>
      ) : (
        <fbt desc="Push: privacy note about what the server keeps">
          Your location is not stored on the server; only emergency alerts and messages for the
          region you chose are sent to this device. Public addresses you enter are kept only to tell
          you when something happens to them, such as a grant you gave being received.
        </fbt>
      )}
    </p>
  );
}

function PushNote({ prefectures }: { prefectures: Array<string> }) {
  const note =
    prefectures.length > 0
      ? fbs(
          [
            'Emergency alerts and safety messages for ',
            fbs.param('prefecture', prefectures.join('、')),
            ' and nationwide are on.',
          ],
          'Push: note after subscribing; the param is the prefecture name',
        )
      : fbs(
          'Nationwide emergency alerts and safety messages are on.',
          'Push: note after subscribing without a prefecture',
        );
  return <p className="text-xs text-success">{note}</p>;
}

export default function PushControl({ vapidPublicKey }: { vapidPublicKey: string | null }) {
  const { prefecture } = usePrefecture();
  const hydrated = useHydrated();
  const device = hydrated ? devicePushState(readPushSupport(), vapidPublicKey) : 'checking';
  const { choice, error, pending, ready, save, stop } = usePush(vapidPublicKey);

  const state = resolvePushState(device, ready, choice?.alerts === true);

  const [accounts, setAccounts] = useState('');

  const addresses = parseAddresses(accounts);
  const invalid = addressesInvalid(addresses);

  const subscribe = () =>
    save({
      accounts: addresses,
      alerts: true,
      prefectures: prefecture ? [prefecture] : [],
    });

  // The monthly reminder (MonthlyReminder) shares this subscription: stopping alerts keeps it.
  const unsubscribe = () => (choice?.reminder ? save({ accounts: [], alerts: false }) : stop());

  return (
    <div className="flex flex-col gap-2.5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <PushStatus state={state} />

        {state === 'ready' ? (
          <Button disabled={pending || invalid} onClick={subscribe} size="sm" variant="soft">
            <fbt desc="Push: subscribe button">Get notifications</fbt>
          </Button>
        ) : state === 'subscribed' ? (
          <Button disabled={pending} onClick={unsubscribe} size="sm" variant="outline">
            <fbt desc="Push: unsubscribe button">Stop notifications</fbt>
          </Button>
        ) : null}
      </div>

      {state === 'ready' ? (
        <AccountsField accounts={accounts} invalid={invalid} onChange={setAccounts} />
      ) : null}

      <PushHint state={state} />
      {state === 'subscribed' && choice ? <PushNote prefectures={choice.prefectures} /> : null}
      <ErrorText error={error} />
    </div>
  );
}
