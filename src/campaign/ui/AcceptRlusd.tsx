import { Link } from '@void/react';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import { OWNER_RESERVE_DROPS } from '../../xrpl/account.ts';
import { trustSetRlusdTx } from '../../xrpl/escrow.ts';
import { formatXrp, useClient } from '../../xrpl/network.ts';
import { formatMicro, readRlusdLine } from '../../xrpl/rlusd.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';

/** An account (a donation box, or the person's own wallet) takes RLUSD only once it has a trust line to the issuer. */
export default function AcceptRlusd({ account, issuer }: { account: string; issuer: string }) {
  const client = useClient();
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const line = useLedger(() => readRlusdLine(client, account, issuer), `${account}:${issuer}`);

  if (line.status !== 'ready') {
    return null;
  }

  if (line.data) {
    return (
      <p className="text-sm text-base-content/70">
        <fbt desc="Accept RLUSD: the account already takes RLUSD; the params are the trust line limit and what it holds">
          This account also receives RLUSD (up to{' '}
          <fbt:param name="limit">{formatMicro(line.data.limit)}</fbt:param> RLUSD; it holds{' '}
          <fbt:param name="balance">{formatMicro(line.data.balance)}</fbt:param> now).
        </fbt>
      </p>
    );
  }

  return (
    <div className="flex flex-col gap-2">
      <Button
        className="w-full sm:w-fit"
        disabled={pending}
        onClick={() =>
          run(async () => {
            await send(trustSetRlusdTx({ account, issuer }));
            line.reload();
          })
        }
        variant="outline"
      >
        <fbt desc="Accept RLUSD: button that adds the trust line so the account can receive RLUSD; the param is the reserve in XRP">
          Turn on receiving RLUSD (sets aside{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP)
        </fbt>
      </Button>
      <p className="text-sm text-base-content/70">
        <fbt desc="Accept RLUSD: what RLUSD is, what receiving it is for, and that the reserve comes back; the param is the reserve in XRP">
          RLUSD is a digital currency worth the same as the US dollar. You need it to receive relief
          money or RLUSD gifts. Turning it on makes{' '}
          <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP of your balance
          a{' '}
          <fbt:param name="link">
            <Link className="link" href="/wallet#reserve">
              <fbt desc="Link to the explanation of the reserve on the Wallet page">reserve</fbt>
            </Link>
          </fbt:param>{' '}
          you cannot use; turning it off gives it back once your RLUSD balance is zero.
        </fbt>
      </p>
      <ErrorText error={error} />
    </div>
  );
}
