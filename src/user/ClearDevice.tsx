import { useState } from 'react';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import Card from '../ui/Card.tsx';
import ConfirmDialog from '../ui/ConfirmDialog.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import { CheckBox } from '../ui/Input.tsx';
import { OfflineLink } from '../ui/nav.tsx';
import { useWallet } from '../xrpl/walletStore.ts';
import useClearDevice from './useClearDevice.ts';

/**
 * Everything this site keeps in this browser: the session, the wallet record, outboxes, saved pages and reads, fate's
 * IndexedDB cache, the service worker and its push subscription. Passkeys live in the OS or password manager, where a
 * website cannot delete them, so the dialog says where to do that.
 */
// `onWalletPage`: the wallet page shows its own forget button above this card, so the offline hint points there.
export default function ClearDevice({ onWalletPage = false }: { onWalletPage?: boolean }) {
  const clearDevice = useClearDevice();
  const wallet = useWallet();
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  const [saved, setSaved] = useState(false);
  const { error, pending, run } = useTask();

  const close = () => {
    setAsking(false);
    setSaved(false);
  };

  const clear = () =>
    run(async () => {
      await clearDevice();
      // A full load, not a router refresh: every in-memory atom still holds what was just removed.
      location.assign('/');
    });

  return (
    <Card title={<fbt desc="Clear device: heading">Clear this browser</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Clear device: what the card is for">
          Leaving a shared or borrowed device? Remove everything this site keeps in this browser:
          sign-in, wallet, unsent messages, saved pages and settings.
        </fbt>
      </p>
      <ErrorText error={error} />
      {online ? null : onWalletPage ? (
        <p className="text-sm text-warning">
          {wallet ? (
            <fbt desc="Clear device: needs a connection; shown on the wallet page, whose Backup card above has the forget button">
              Connect to the internet first: signing out has to reach the server. To remove only the
              wallet now, press “Forget this wallet on this device” in the Backup card above.
            </fbt>
          ) : (
            <fbt desc="Clear device: needs a connection; shown on the wallet page when this device has no wallet">
              Connect to the internet first: signing out has to reach the server.
            </fbt>
          )}
        </p>
      ) : (
        <p className="text-sm text-warning">
          <fbt desc="Clear device: needs a connection">
            Connect to the internet first: signing out has to reach the server. To remove only the
            wallet now, press{' '}
            <fbt:param name="link">
              <OfflineLink className="link" href="/wallet">
                <fbt desc="Clear device: offline link; must read exactly like the wallet page's forget button">
                  Forget this wallet on this device
                </fbt>
              </OfflineLink>
            </fbt:param>{' '}
            on the wallet page.
          </fbt>
        </p>
      )}
      <div>
        <Button disabled={pending || !online} onClick={() => setAsking(true)} variant="outline">
          <fbt desc="Clear device: open the dialog">Clear this browser…</fbt>
        </Button>
      </div>
      {asking ? (
        <ConfirmDialog
          confirm={<fbt desc="Clear device: confirm button">Clear everything</fbt>}
          danger
          disabled={pending || !online || (wallet !== null && !saved)}
          onCancel={close}
          onConfirm={() => void clear()}
          title={<fbt desc="Clear device: dialog heading">Clear this browser?</fbt>}
        >
          <ul className="list-disc ps-5 text-sm">
            <li>
              <fbt desc="Clear device: signs out">You are signed out here.</fbt>
            </li>
            <li>
              <fbt desc="Clear device: unsent items are lost">
                Safety reports, posts and payments waiting to be sent are deleted.
              </fbt>
            </li>
            <li>
              <fbt desc="Clear device: passkeys stay in the OS">
                Passkeys stay in this device’s passkey or password manager. Delete them there if the
                device is not yours.
              </fbt>
            </li>
          </ul>
          {wallet ? (
            <>
              <p className="text-sm font-medium">
                <fbt desc="Clear device: the wallet is removed too">
                  The wallet on this device is removed. Its funds stay on the ledger, but only your
                  backup can bring it back.
                </fbt>
              </p>
              <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
                <CheckBox checked={saved} onChange={(event) => setSaved(event.target.checked)} />
                <fbt desc="Clear device: wallet backup confirmation">
                  I have saved the wallet backup somewhere safe.
                </fbt>
              </label>
            </>
          ) : null}
        </ConfirmDialog>
      ) : null}
    </Card>
  );
}
