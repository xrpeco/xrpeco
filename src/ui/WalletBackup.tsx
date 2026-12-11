import { useState, useSyncExternalStore } from 'react';
import { detectBackup } from '../xrpl/backup.ts';
import { Button } from './Button.tsx';
import Card from './Card.tsx';
import { CheckBox } from './Input.tsx';

// Kept in memory outside React: a language change remounts the whole tree (fbtee keys its children by locale), and
// a new wallet's backup is shown only this once. The secret is never written to storage; only the address whose
// confirmation is still pending is kept in sessionStorage so a page reload does not silently skip the confirmation.
const BACKUP_PENDING_KEY = 'eco:backup-pending';
let pendingBackup: string | null = null;
const listeners = new Set<() => void>();

const notifyBackup = () => {
  for (const listener of listeners) {
    listener();
  }
};

const readPendingAddress = (): string | null => {
  try {
    return typeof sessionStorage === 'undefined'
      ? null
      : sessionStorage.getItem(BACKUP_PENDING_KEY);
  } catch {
    return null;
  }
};

const writePendingAddress = (address: string | null) => {
  try {
    if (typeof sessionStorage === 'undefined') {
      return;
    }

    if (address) {
      sessionStorage.setItem(BACKUP_PENDING_KEY, address);
    } else {
      sessionStorage.removeItem(BACKUP_PENDING_KEY);
    }
  } catch {
    // Private browsing or blocked storage: memory-only fallback still works.
  }
};

const setPendingBackup = (backup: string | null, address?: string) => {
  pendingBackup = backup;
  writePendingAddress(backup ? (address ?? null) : null);
  notifyBackup();
};

export const clearBackupUnconfirmed = () => {
  writePendingAddress(null);
  notifyBackup();
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

/** The backup of the wallet just made, until the visitor confirms they wrote it down. */
export const useNewBackup = () =>
  [
    useSyncExternalStore(
      subscribe,
      () => pendingBackup,
      () => null,
    ),
    setPendingBackup,
  ] as const;

/** True when the page reloaded while the visitor had not yet confirmed writing down `address`'s backup. */
export const useBackupUnconfirmed = (address: string | undefined) =>
  useSyncExternalStore(
    subscribe,
    () => Boolean(address && pendingBackup === null && readPendingAddress() === address),
    () => false,
  );
// Shown wherever a backup is on screen: a new wallet's, and the one /wallet shows again.
export const BackupText = ({ text }: { text: string }) => {
  const parts = text.split(' ');
  const secretNumbers = detectBackup(text) === 'secret-numbers';

  return (
    <>
      {parts.length === 1 ? (
        <p className="rounded-field bg-base-200 px-3 py-2 font-mono text-lg break-all">{text}</p>
      ) : (
        <>
          {secretNumbers ? (
            <p className="text-sm">
              <fbt desc="Wallet: the Secret Numbers groups are labelled A to H; copy them in that order">
                Copy them in order, from A at the top left to H.
              </fbt>
            </p>
          ) : null}
          <ol
            className={
              secretNumbers
                ? 'grid grid-cols-2 gap-2 font-mono text-lg sm:grid-cols-4'
                : 'grid grid-cols-2 gap-2 font-mono text-lg sm:grid-cols-3'
            }
          >
            {parts.map((part, index) => (
              <li className="rounded-field bg-base-200 px-2 py-1" key={index}>
                {/* Secret Numbers are lettered A–H, as Xaman shows them, so a two-column grid has one reading order. */}
                <span className="mr-1 text-xs text-base-content/70">
                  {secretNumbers ? String.fromCharCode(65 + index) : index + 1}
                </span>
                {part}
              </li>
            ))}
          </ol>
        </>
      )}
      <div role="note" className="alert alert-soft text-sm alert-warning">
        <fbt desc="Wallet: caution shown with the backup about keeping it as a screenshot">
          If you keep this as a screenshot, be careful where it goes. Photos are often sent to
          iCloud, Google Photos and similar services by themselves. Anyone who sees this picture can
          move your money. If you can, copy it onto paper instead.
        </fbt>
      </div>
    </>
  );
};

/** The one time a new wallet's backup is shown; nothing stores it, so closing this loses it. */
export default function WalletBackup({ backup, onDone }: { backup: string; onDone: () => void }) {
  const [copied, setCopied] = useState(false);

  return (
    <Card title={<fbt desc="Wallet: backup heading">Write this down</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Wallet: backup explanation">
          Your passkey unlocks this wallet only in this browser, at this web address. A new phone,
          another browser, cleared site data or another xrpeco web address needs this backup: it is
          the only way back to the funds. Keep it on paper, never in a photo or a chat.
        </fbt>{' '}
        <fbt desc="Wallet: the backup can be shown again later from the Wallet page while this device and its passkey work">
          You can see it again later with “Show backup” on the Wallet page, as long as this device
          and its passkey work. If you lose this device you cannot, so write it on paper now.
        </fbt>
      </p>
      <BackupText text={backup} />
      {/* One tap on the button closes this screen, so it waits for a tick, like the forget dialog on /wallet. */}
      <label className="flex min-h-10 cursor-pointer items-center gap-2 text-sm">
        <CheckBox checked={copied} onChange={(event) => setCopied(event.target.checked)} />
        <fbt desc="Wallet: tick before closing the new wallet backup">
          I copied it onto paper and checked it for mistakes.
        </fbt>
      </label>
      <Button action={onDone} disabled={!copied}>
        <fbt desc="Wallet: confirm backup button">I wrote it down</fbt>
      </Button>
    </Card>
  );
}
