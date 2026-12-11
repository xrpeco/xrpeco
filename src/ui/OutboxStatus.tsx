import type { ReactNode } from 'react';
import cx from '../lib/cx.tsx';
import type { OutboxEntry } from '../xrpl/offline.ts';

// Functions, not elements: an `<fbt>` built at module load would keep the language of the first render.
const statuses: Record<
  OutboxEntry['status'],
  () => { badge: string; explain: ReactNode; label: ReactNode }
> = {
  bounced: () => ({
    badge: 'badge-error',
    explain: (
      <fbt desc="Outbox: what bounced means">
        The ledger refused it. The amount did not move, but the network fee may have been charged.
      </fbt>
    ),
    label: <fbt desc="Outbox: bounced">Bounced</fbt>,
  }),
  queued: () => ({
    badge: 'badge-warning',
    explain: (
      <fbt desc="Outbox: what pending means">
        Saved on this device. It is sent automatically when there is signal.
      </fbt>
    ),
    label: <fbt desc="Outbox: pending">Pending</fbt>,
  }),
  sent: () => ({
    badge: 'badge-info',
    explain: (
      <fbt desc="Outbox: what sent-waiting means">
        Sent to the ledger. Waiting for it to be confirmed.
      </fbt>
    ),
    label: <fbt desc="Outbox: sent">Sent, waiting</fbt>,
  }),
  settled: () => ({
    badge: 'badge-success',
    explain: (
      <fbt desc="Outbox: what settled means">Confirmed on the ledger. The payment has arrived.</fbt>
    ),
    label: <fbt desc="Outbox: settled">Settled</fbt>,
  }),
};

/** An outbox entry's state as a badge, what it means in plain words, and the ledger's code when refused. */
export default function OutboxStatus({ entry }: { entry: OutboxEntry }) {
  const { badge, explain, label } = statuses[entry.status]();

  return (
    <span className="flex basis-full flex-wrap items-center gap-2 text-sm">
      <span className={cx('badge badge-soft badge-sm whitespace-nowrap', badge)}>{label}</span>
      <span className="text-base-content/80">{explain}</span>
      {entry.status === 'bounced' ? (
        <span className="font-mono text-xs break-all text-error">{entry.result}</span>
      ) : null}
    </span>
  );
}
