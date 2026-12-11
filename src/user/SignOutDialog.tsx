import { fbs } from 'fbtee';
import { X } from 'lucide-react';
import { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import ConfirmDialog from '../ui/ConfirmDialog.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import { CheckBox } from '../ui/Input.tsx';
import { useWallet } from '../xrpl/walletStore.ts';
import useClearDevice from './useClearDevice.ts';
import useSignOut from './useSignOut.ts';

/**
 * Signing out keeps the wallet unless the person picks removal and confirms the backup: losing the wallet record
 * without a backup loses the funds, so a plain "Sign out" must never do it.
 */
export default function SignOutDialog({
  leave = () => location.assign('/'),
  onClose,
}: {
  // A full load, not a router refresh, after removal: every in-memory atom still holds what was just removed.
  leave?: () => void;
  onClose: () => void;
}) {
  const signOut = useSignOut();
  const clearDevice = useClearDevice();
  const online = useOnline();
  const name = useId();
  const [remove, setRemove] = useState(false);
  const [saved, setSaved] = useState(false);
  const { error, pending, run } = useTask();
  // The keep-wallet sign-out runs outside `run` (see `confirm`), so its progress and failure are kept here.
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState<string | null>(null);

  const confirm = () => {
    if (remove) {
      run(async () => {
        await clearDevice();
        leave();
      });

      return;
    }

    // Outside `run`: the router refresh inside sign-out waits for a commit that an enclosing transition holds back
    // until the task ends, so awaiting it there never settles. The dialog stays open until the session has ended, so
    // a failed sign-out is reported here instead of leaving the person signed in without a word.
    setSignOutError(null);
    setSigningOut(true);
    signOut().then(onClose, (error_: unknown) => {
      setSignOutError(messageOf(error_));
      setSigningOut(false);
    });
  };

  const choice = (value: boolean) => (
    <input
      checked={remove === value}
      className="radio mt-0.5 radio-sm radio-primary"
      name={name}
      onChange={() => {
        setRemove(value);
        setSaved(false);
      }}
      type="radio"
    />
  );

  return (
    <ConfirmDialog
      confirm={
        remove ? (
          <fbt desc="Sign out dialog: confirm removing the wallet">Sign out and remove</fbt>
        ) : (
          <fbt desc="Logout button">Sign out</fbt>
        )
      }
      danger={remove}
      disabled={pending || signingOut || !online || (remove && !saved)}
      onCancel={onClose}
      onConfirm={confirm}
      title={<fbt desc="Sign out dialog: heading">Sign out?</fbt>}
    >
      <p className="text-sm">
        <fbt desc="Sign out dialog: money is on the ledger">
          Your money is not kept inside this app. It stays on the XRP Ledger whichever you choose.
        </fbt>
      </p>
      <label className="flex cursor-pointer gap-3 rounded-box border border-base-300 p-3 has-checked:border-primary">
        {choice(false)}
        <span className="flex flex-col gap-1 text-sm">
          <span className="font-medium">
            <fbt desc="Sign out dialog: keep the wallet option">Keep the wallet on this device</fbt>
          </span>
          <span className="text-base-content/70">
            <fbt desc="Sign out dialog: keep the wallet explanation">
              Recommended for your own phone. Sign in again later and pay as before.
            </fbt>
          </span>
        </span>
      </label>
      <label className="flex cursor-pointer gap-3 rounded-box border border-base-300 p-3 has-checked:border-error">
        {choice(true)}
        <span className="flex flex-col gap-1 text-sm">
          <span className="font-medium">
            <fbt desc="Sign out dialog: remove the wallet option">
              Also remove the wallet from this device
            </fbt>
          </span>
          <span className="text-base-content/70">
            <fbt desc="Sign out dialog: remove the wallet explanation">
              For a shared or borrowed phone. Safety reports, posts and payments not yet sent, and
              saved pages, are deleted too.
            </fbt>
          </span>
        </span>
      </label>
      {remove ? (
        <>
          <div className="alert alert-soft text-sm alert-warning" role="note">
            <span>
              <fbt desc="Sign out dialog: only the backup brings the wallet back">
                Only your backup (the recovery words or numbers you wrote down) can bring this
                wallet back. Without it, nobody can use the money on the ledger again.
              </fbt>
            </span>
          </div>
          <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
            <CheckBox checked={saved} onChange={(event) => setSaved(event.target.checked)} />
            <fbt desc="Clear device: wallet backup confirmation">
              I have saved the wallet backup somewhere safe.
            </fbt>
          </label>
        </>
      ) : null}
      {online ? null : (
        <p className="text-sm text-warning">
          <fbt desc="Clear device: needs a connection">
            Connect to the internet first: signing out has to reach the server.
          </fbt>
        </p>
      )}
      <ErrorText error={error ?? signOutError} />
    </ConfirmDialog>
  );
}

const messageOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

// A failed sign-out with no dialog open (this device holds no wallet), shown where the dialog would have been.
const SignOutFailed = ({ error, onClose }: { error: string; onClose: () => void }) => (
  <div className="toast toast-center z-40 mb-20 sm:toast-end sm:mb-0">
    <div className="alert max-w-[calc(100vw-2rem)] shadow-lg">
      <ErrorText error={error} />
      <button
        aria-label={fbs('Close', 'Toast: close button')}
        className="btn btn-circle btn-ghost btn-xs"
        onClick={onClose}
        type="button"
      >
        <X aria-hidden className="size-4" />
      </button>
    </div>
  </div>
);

/** "Sign out" for the header and the drawer: asks first only when this device holds a wallet. */
export function useSignOutChoice() {
  const wallet = useWallet();
  const signOut = useSignOut();
  const [asking, setAsking] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  return {
    // In <body>: the account popover and the closed drawer hide their contents, a dialog inside them included.
    dialog: asking
      ? createPortal(<SignOutDialog onClose={() => setAsking(false)} />, document.body)
      : failed
        ? createPortal(
            <SignOutFailed error={failed} onClose={() => setFailed(null)} />,
            document.body,
          )
        : null,
    signOut: () => {
      setFailed(null);

      if (wallet) {
        setAsking(true);
      } else {
        signOut().catch((error: unknown) => setFailed(messageOf(error)));
      }
    },
  };
}
