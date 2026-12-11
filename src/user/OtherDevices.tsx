import { fbs } from 'fbtee';
import { useState } from 'react';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import Card from '../ui/Card.tsx';
import ConfirmDialog from '../ui/ConfirmDialog.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import AuthClient from './AuthClient.ts';

/**
 * A lost phone or a shared computer: end every other session from here. Better Auth keeps a signed session cookie for
 * 5 minutes (auth.ts `cookieCache`), so for that long another device keeps working, staff actions included: only the
 * session's end stops it, not removing a passkey.
 */
export default function OtherDevices() {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const { error, pending, run } = useTask();

  const signOutOthers = () =>
    run(async () => {
      const result = await AuthClient.revokeOtherSessions();

      if (result.error) {
        throw new Error(
          fbs('Could not sign out the other devices.', 'Account: revoking other sessions failed'),
        );
      }

      setAsking(false);
      setDone(true);
    });

  return (
    <Card title={<fbt desc="Account: other devices heading">Other devices</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Account: why to sign out other devices">
          Lost a phone, or signed in on a shared computer? Sign out everywhere except here. Then
          remove that device’s passkey above, and delete it in the device’s own passkey settings
          too: a website cannot remove it from there.
        </fbt>
      </p>
      {done ? (
        <div className="alert alert-soft text-sm alert-success" role="status">
          <fbt desc="Account: other devices were signed out">
            Other devices are signed out. A page already open there may keep working for up to 5
            minutes.
          </fbt>
        </div>
      ) : null}
      <ErrorText error={error} />
      <div>
        <Button disabled={pending} onClick={() => setAsking(true)} variant="outline">
          <fbt desc="Account: sign out other devices button">Sign out on all other devices</fbt>
        </Button>
      </div>
      {asking ? (
        <ConfirmDialog
          confirm={<fbt desc="Account: confirm signing out other devices">Sign them out</fbt>}
          danger
          disabled={pending}
          onCancel={() => setAsking(false)}
          onConfirm={() => void signOutOthers()}
          title={
            <fbt desc="Account: dialog heading for signing out other devices">
              Sign out on all other devices?
            </fbt>
          }
        >
          <p className="text-sm">
            <fbt desc="Account: what signing out other devices does">
              Every other browser signed in to this account has to sign in again with a passkey.
              This device stays signed in. Wallets stay where they are: a wallet lives on its own
              device and is not part of the session.
            </fbt>
          </p>
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}
