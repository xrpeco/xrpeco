import { useLocaleContext } from 'fbtee';
import { cancelDate, formatEscrowAmount, readEscrowEntry } from '../xrpl/escrow.ts';
import { formatXrp, useClient } from '../xrpl/network.ts';
import useLedger from '../xrpl/useLedger.ts';

/**
 * What a relayed relief claim is, for the person about to send it on: who signed it and which escrow it finishes
 * (both from the signed transaction, so they cannot be wrong), and, when the ledger answers, what that escrow holds,
 * for whom and until when. A claim whose escrow cannot be read (no signal yet, already finished) shows the first two only.
 */
export default function ClaimDetails({
  claim,
}: {
  claim: { from: string; offerSequence: number; owner: string };
}) {
  const { locale } = useLocaleContext();
  const client = useClient();

  const escrow = useLedger(
    () => readEscrowEntry(client, claim.owner, claim.offerSequence),
    `${claim.owner}:${claim.offerSequence}`,
  );

  const held = escrow.status === 'ready' ? escrow.data : null;
  const until = held ? cancelDate(held) : null;

  return (
    <div className="flex flex-col gap-1 text-sm">
      <p className="break-all">
        <fbt desc="Receive: who signed a relayed relief claim">
          Signed by <fbt:param name="account">{claim.from}</fbt:param>
        </fbt>
      </p>
      <p className="break-all">
        <fbt desc="Receive: which escrow a relayed relief claim finishes">
          It finishes escrow <fbt:param name="sequence">{claim.offerSequence}</fbt:param> of{' '}
          <fbt:param name="owner">{claim.owner}</fbt:param>.
        </fbt>
      </p>
      {held ? (
        <p className="break-all">
          <fbt desc="Receive: what the escrow of a relayed claim holds; params are the amount and who receives it">
            The escrow holds{' '}
            <fbt:param name="amount">{formatEscrowAmount(held.Amount, formatXrp)}</fbt:param> for{' '}
            <fbt:param name="destination">{held.Destination}</fbt:param>.
          </fbt>
        </p>
      ) : null}
      {until ? (
        <p>
          <fbt desc="Receive: until when a relayed claim can finish its escrow; the param is the date">
            It can be finished until{' '}
            <fbt:param name="date">{until.toLocaleString(locale)}</fbt:param>; after that it goes
            back to its owner.
          </fbt>
        </p>
      ) : null}
    </div>
  );
}
