import * as v from 'valibot';

// Only constants and loose views: `useOutboxFlush` and `useWaiting` run on every page, so they must not pull in the
// ledger client, ed25519 or the outboxes' own schemas just to learn whether anything waits.

/** Fired when something new waits to be sent; `useOutboxFlush` answers it. Status updates do not fire it. */
export const QUEUED_EVENT = 'eco:outbox-queued';

export const PAYMENT_OUTBOX_KEY = 'eco:outbox';
export const ANPI_OUTBOX_KEY = 'eco:anpi-outbox';
export const POST_OUTBOX_KEY = 'eco:post-outbox';
export const PROXY_OUTBOX_KEY = 'eco:proxy-anpi-outbox';

/** The signed-report outboxes: each item waits until the server answers it. */
export const REPORT_OUTBOX_KEYS = [ANPI_OUTBOX_KEY, POST_OUTBOX_KEY, PROXY_OUTBOX_KEY];

/** A payment outbox as the header sees it: only the status of each entry. */
export const paymentList = v.array(v.object({ status: v.string() }));

/** A signed payment the network has not accepted yet. */
export const isWaitingPayment = (entry: { status: string }) =>
  entry.status === 'queued' || entry.status === 'sent';
