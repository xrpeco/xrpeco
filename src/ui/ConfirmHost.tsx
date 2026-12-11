import { useSyncExternalStore } from 'react';
import { readPendingConfirm, subscribeConfirm } from '../xrpl/confirm.ts';
import ConfirmDialog from './ConfirmDialog.tsx';

export default function ConfirmHost() {
  const pending = useSyncExternalStore(subscribeConfirm, readPendingConfirm, () => null);

  // Keyed by the question, so each one mounts its own dialog; Esc and the backdrop answer "no".
  return pending ? (
    <ConfirmDialog
      confirm={<fbt desc="Mainnet send confirm: send">Send</fbt>}
      key={pending.id}
      onCancel={() => pending.answer(false)}
      onConfirm={() => pending.answer(true)}
      title={<fbt desc="Mainnet send confirm: heading">Send on mainnet?</fbt>}
    >
      <div className="alert alert-soft text-sm alert-warning" role="note">
        <span>
          <fbt desc="Mainnet send confirm: warning">
            This is the live XRP Ledger (mainnet). Real money moves and cannot be taken back.
          </fbt>
        </span>
      </div>
      <ul className="flex flex-col gap-1 font-mono text-xs break-all">
        {pending.lines.map((line, index) => (
          // A fixed list of lines for one confirmation; it never reorders.
          // react-doctor-disable-next-line react-doctor/no-array-index-as-key
          <li key={index}>{line}</li>
        ))}
      </ul>
    </ConfirmDialog>
  ) : null;
}
