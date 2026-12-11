import { fbs } from 'fbtee';
import { useState } from 'react';
import { httpStatusText } from '../lib/formatError.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import ConfirmDialog from '../ui/ConfirmDialog.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import { utf8 } from '../xrpl/hex.ts';
import { withWallet } from '../xrpl/wallet.ts';
import { useWallet } from '../xrpl/walletStore.ts';
import { type DeletionKind, deletionMessage } from './deletion.ts';

const urls: Record<DeletionKind, string> = {
  anpi: '/api/anpi',
  post: '/api/posts',
  'proxy-anpi': '/api/proxy-anpi',
};

/**
 * Shown only on items the current wallet signed (`owner`). Online only: the deletion carries a ten-minute timestamp, so
 * queueing it for later signal would only make it stale.
 */
export default function DeleteItem({
  id,
  kind,
  onDeleted,
  owner,
}: {
  id: string;
  kind: DeletionKind;
  onDeleted: () => void;
  owner: string;
}) {
  const wallet = useWallet();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const { error, pending, run } = useTask();

  if (wallet?.address !== owner) {
    return null;
  }

  const remove = () =>
    run(async () => {
      const message = deletionMessage({
        address: owner,
        at: Math.floor(Date.now() / 1000),
        id,
        kind,
      });

      const body = await withWallet((signer) => ({
        k: signer.publicKey,
        m: message,
        s: signer.signMessage(utf8(message)),
      }));

      const response = await fetch(urls[kind], {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'DELETE',
      });

      if (!response.ok) {
        throw new Error(
          fbs(
            [
              'Could not delete it. ',
              fbs.param('reason', httpStatusText(response.status, { signed: true })),
            ],
            'Delete: the server refused; the param says why and what to do',
          ),
        );
      }

      setOpen(false);
      onDeleted();
    });

  return (
    <>
      <Button
        className="self-start"
        disabled={!online}
        onClick={() => setOpen(true)}
        size="xs"
        variant="ghost"
      >
        <fbt desc="Delete: open confirm button">Delete</fbt>
      </Button>
      {online ? null : (
        <p className="text-xs text-base-content/70">
          <fbt desc="Delete: offline note">Deleting needs signal.</fbt>
        </p>
      )}
      {open ? (
        <ConfirmDialog
          confirm={
            <>
              {pending ? <span aria-hidden className="loading loading-xs loading-spinner" /> : null}
              <fbt desc="Delete: confirm button">Delete with passkey</fbt>
            </>
          }
          danger
          disabled={pending || !online}
          onCancel={() => setOpen(false)}
          onConfirm={remove}
          title={<fbt desc="Delete: confirm heading">Delete this for good?</fbt>}
        >
          <p className="text-sm">
            <fbt desc="Delete: confirm explanation">
              It is removed from xrpeco and cannot be posted again. We cannot remove copies people
              already saved or scanned.
            </fbt>
          </p>
          <ErrorText error={error} />
        </ConfirmDialog>
      ) : null}
    </>
  );
}
