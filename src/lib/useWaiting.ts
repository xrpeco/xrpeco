import * as v from 'valibot';
import { useWallet } from '../xrpl/walletStore.ts';
import {
  ANPI_OUTBOX_KEY,
  isWaitingPayment,
  PAYMENT_OUTBOX_KEY,
  POST_OUTBOX_KEY,
  PROXY_OUTBOX_KEY,
} from './outboxKeys.ts';
import { storedAtom, useStored } from './storage.ts';

// Counting views only. The header is on every page, so it reads the keys with loose schemas instead of importing the
// outboxes' own modules (ledger client, ed25519, signature checks).
const reportList = v.array(v.object({ s: v.string() }));

const paymentsAtom = storedAtom(
  PAYMENT_OUTBOX_KEY,
  v.array(v.object({ from: v.optional(v.string()), status: v.string() })),
  [],
);
const anpiAtom = storedAtom(ANPI_OUTBOX_KEY, reportList, []);
const postsAtom = storedAtom(POST_OUTBOX_KEY, reportList, []);
const proxyAtom = storedAtom(PROXY_OUTBOX_KEY, reportList, []);

type Waiting = { anpi: number; outgoing: number; payments: number; posts: number; proxy: number };

/**
 * Where the waiting items are listed. A payment this device signed is shown again as a QR only on /wallet; /receive
 * lists the ones it received.
 */
export const waitingHref = ({ anpi, outgoing, payments, proxy }: Waiting) =>
  outgoing > 0
    ? '/wallet'
    : payments > 0
      ? '/receive'
      : anpi > 0
        ? '/anpi'
        : proxy > 0
          ? '/proxy'
          : '/board';

/** What this device still owes the network: signed payments and signed reports (safety, board, proxy) not yet accepted. */
export default function useWaiting(): Waiting {
  const payments = useStored(paymentsAtom).filter(isWaitingPayment);
  const address = useWallet()?.address;

  return {
    anpi: useStored(anpiAtom).length,
    outgoing: address ? payments.filter(({ from }) => from === address).length : 0,
    payments: payments.length,
    posts: useStored(postsAtom).length,
    proxy: useStored(proxyAtom).length,
  };
}
