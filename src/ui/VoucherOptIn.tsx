import { useState } from 'react';
import useTask from '../lib/useTask.ts';
import { OWNER_RESERVE_DROPS } from '../xrpl/account.ts';
import { formatXrp, useClient } from '../xrpl/network.ts';
import { useSend } from '../xrpl/send.ts';
import useLedger from '../xrpl/useLedger.ts';
import { authorizeVoucherTx, readCanHold } from '../xrpl/voucher.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';

// A holder must opt in to an MPT before anyone can send it; this costs the holder one owner reserve.
export default function VoucherOptIn({ holder, voucherId }: { holder: string; voucherId: string }) {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [done, setDone] = useState(false);
  const canHold = useLedger(() => readCanHold(client, voucherId, holder), `${voucherId}:${holder}`);

  if (canHold.status === 'error') {
    return <ErrorText error={canHold.error} />;
  }

  if (canHold.status !== 'ready') {
    return null;
  }

  if (!canHold.data) {
    return (
      <p className="text-sm text-base-content/70" role="status">
        <fbt desc="Voucher opt-in: this wallet has no credential that lets the issuer allow it">
          Only people this issuer chose as voucher recipients, and its shops, can hold these
          vouchers. Accept its recipient or shop credential in your wallet first.
        </fbt>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <p className="text-sm text-base-content/70">
        <fbt desc="Voucher opt-in: explanation of who receives the vouchers and the reserve">
          This issuer hands out vouchers to people it chose as recipients, and to its shops. Accept
          the voucher first so it can reach your wallet. Accepting sets aside{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP as a reserve.
          The issuer then allows your wallet and sends the vouchers.
        </fbt>
      </p>
      {done ? (
        <span className="badge badge-soft badge-success" role="status">
          <fbt desc="Voucher opt-in: done">Ready to receive vouchers</fbt>
        </span>
      ) : (
        <Button
          disabled={pending}
          onClick={() =>
            run(async () => {
              await send(authorizeVoucherTx(holder, voucherId));
              setDone(true);
            })
          }
          variant="soft"
        >
          <fbt desc="Voucher opt-in: button">Accept this voucher</fbt>
        </Button>
      )}
      <ErrorText error={error} />
    </div>
  );
}
