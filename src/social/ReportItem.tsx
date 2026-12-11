import { fbs } from 'fbtee';
import { useState } from 'react';
import { httpStatusText } from '../lib/formatError.ts';
import useOnline from '../lib/useOnline.ts';
import useTask from '../lib/useTask.ts';
import { Button } from '../ui/Button.tsx';
import ConfirmDialog from '../ui/ConfirmDialog.tsx';
import ErrorText from '../ui/ErrorText.tsx';
import { utf8 } from '../xrpl/hex.ts';
import { useClient } from '../xrpl/network.ts';
import { withWallet } from '../xrpl/wallet.ts';
import { useWallet } from '../xrpl/walletStore.ts';
import { signIfAccountOpen } from './post.ts';
import { reportMessage } from './report.ts';

/** For reports and photo posts, which the server takes only from an account open on the ledger. */
export const UnfundedNote = () => (
  <div className="alert alert-soft text-sm alert-warning" role="alert">
    <span>
      <fbt desc="Board: the wallet has no account on the ledger yet, so reports and photo posts are not possible; nothing was signed">
        This wallet is not open on the ledger yet, so nothing was signed. Add test XRP on the{' '}
        <a className="link font-semibold" href="/wallet">
          wallet page
        </a>
        , then try again.
      </fbt>
    </span>
  </div>
);

/**
 * Shown on other people's posts when this device has a wallet: the report is signed, so one wallet counts once.
 * Online only, like a deletion: the signed time must be fresh when it arrives.
 */
export default function ReportItem({
  author,
  onReported,
  postId,
}: {
  author: string;
  onReported: () => void;
  postId: string;
}) {
  const wallet = useWallet();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const { error, pending, run } = useTask();
  const client = useClient();
  const [reported, setReported] = useState(false);
  const [unfunded, setUnfunded] = useState(false);

  if (!wallet || wallet.address === author) {
    return null;
  }

  if (reported) {
    return (
      <span className="text-xs text-base-content/70" role="status">
        <fbt desc="Report: shown after the report was accepted">Reported. Thank you.</fbt>
      </span>
    );
  }

  const report = () =>
    run(async () => {
      const message = reportMessage({
        address: wallet.address,
        at: Math.floor(Date.now() / 1000),
        postId,
      });

      const body = await signIfAccountOpen(client, wallet.address, () =>
        withWallet((signer) => ({
          k: signer.publicKey,
          m: message,
          s: signer.signMessage(utf8(message)),
        })),
      );

      if (!body) {
        setUnfunded(true);

        return;
      }

      const response = await fetch('/api/post-reports', {
        body: JSON.stringify(body),
        headers: { 'content-type': 'application/json' },
        method: 'POST',
      });

      if (response.status === 403) {
        throw new Error(
          fbs(
            'Only a wallet with XRP on the ledger can report. Add XRP to this wallet (for example from the test faucet), then try again.',
            'Report: the reporting wallet has no funded ledger account yet',
          ),
        );
      }

      if (!response.ok) {
        throw new Error(
          fbs(
            [
              'Could not report this post. ',
              fbs.param('reason', httpStatusText(response.status, { signed: true })),
            ],
            'Report: the server refused; the param says why and what to do',
          ),
        );
      }

      setOpen(false);
      setReported(true);
      onReported();
    });

  return (
    <>
      <Button disabled={!online} onClick={() => setOpen(true)} size="sm" variant="ghost">
        <fbt desc="Board: report misinformation button">Report possible misinformation</fbt>
      </Button>
      {open ? (
        <ConfirmDialog
          confirm={
            <>
              {pending ? <span aria-hidden className="loading loading-xs loading-spinner" /> : null}
              <fbt desc="Report: confirm button">Report with passkey</fbt>
            </>
          }
          danger
          disabled={pending || !online}
          onCancel={() => setOpen(false)}
          onConfirm={report}
          title={
            <fbt desc="Report: confirm heading">Report this post as possible misinformation?</fbt>
          }
        >
          <p className="text-sm">
            <fbt desc="Report: what a report does">
              Your wallet signs the report, so it counts once. Posts are never hidden or deleted:
              after three reports the post is marked for caution, and xrpeco staff check it against
              official sources.
            </fbt>
          </p>
          <ErrorText error={error} />
          {unfunded ? <UnfundedNote /> : null}
        </ConfirmDialog>
      ) : null}
    </>
  );
}
