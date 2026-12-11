import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { Snowflake, UserX } from 'lucide-react';
import { useState } from 'react';
import type { SharedData } from '../../lib/shared.ts';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Input from '../../ui/Input.tsx';
import { refundPaymentTx, revokeCredentialTx } from '../../xrpl/control.ts';
import { rlusdAmount } from '../../xrpl/escrow.ts';
import { ELIGIBILITY_TYPE } from '../engine.ts';
import { postAction } from './reliefView.ts';
import type useReliefActions from './useReliefActions.ts';

type SetTxPreview = ReturnType<typeof useReliefActions>['setLastTxPreview'];

/**
 * Staff only: ends an accredited proxy's ECO_DAIRI before its term (the route sends the issuer's CredentialDelete, or
 * queues it for a second signature). The route checks staff again.
 */
function RevokeProxy() {
  const [proxy, setProxy] = useState('');
  const [done, setDone] = useState<{ hashes: Array<string>; pending: boolean } | null>(null);
  const { error, pending, run } = useTask();

  return (
    <form
      className="flex flex-wrap items-end gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        run(async () => {
          setDone(null);
          const revoked = await postAction({ action: 'revokeProxy', proxy: proxy.trim() });
          setDone({ hashes: revoked.hashes ?? [], pending: Boolean(revoked.pending) });
        });
      }}
    >
      <label className="fieldset grow">
        <span className="fieldset-legend">
          <fbt desc="Relief fraud controls: label of the proxy account to revoke">
            Proxy account to revoke (ECO_DAIRI)
          </fbt>
        </span>
        <Input
          autoCapitalize="off"
          autoComplete="off"
          className="font-mono"
          onChange={(event) => setProxy(event.target.value)}
          placeholder="r…"
          required
          spellCheck={false}
          value={proxy}
        />
      </label>
      <Button
        className="max-sm:min-h-11"
        disabled={pending}
        size="xs"
        type="submit"
        variant="outline"
      >
        <UserX aria-hidden className="size-4" />
        <fbt desc="Relief button: revoke an accredited proxy's credential now">
          Revoke proxy now (CredentialDelete)
        </fbt>
      </Button>
      <ErrorText error={error} />
      {done ? (
        <p className="w-full text-xs break-all text-success" role="status">
          {done.pending ? (
            <fbt desc="Relief fraud controls: the proxy revocation waits for a second staff signature">
              Waiting for a second staff member to approve the revocation.
            </fbt>
          ) : (
            <fbt desc="Relief fraud controls: the proxy credential was deleted, with the transaction hash">
              Revoked. Claims naming this credential now fail on the ledger. Transaction:
              <fbt:param name="hash">{done.hashes.join(', ')}</fbt:param>
            </fbt>
          )}
        </p>
      ) : null}
    </form>
  );
}

// The issuers come from the page: `src/demo/` is the scenario's, and UI components may not import it.
export default function ReliefFraudControls({
  credentialIssuer,
  donor,
  household,
  issuer,
  onPreview,
}: {
  credentialIssuer: string;
  donor: { title: string; wallet: string };
  household: { name: string; wallet: string };
  issuer: string;
  onPreview: SetTxPreview;
}) {
  const { auth } = useShared<SharedData>();

  return (
    <Card>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <Snowflake aria-hidden className="size-5 text-info" />
            <fbt desc="Relief card heading: fraud controls">
              Fraud controls and refunds (XRPL native)
            </fbt>
          </h2>
          <p className="text-xs text-base-content/70">
            <fbt desc="Relief fraud controls: what the buttons below can do">
              If fraud, a hijacked wallet or a wrong payout turns up, the municipality revokes the
              credential (XLS-70) or the household signs an agreed refund. Freezing or clawing back
              RLUSD is for its issuer (Ripple) alone, not the fund or the municipality.
            </fbt>
          </p>
        </div>
        <span className="badge h-auto badge-soft py-0.5 text-left badge-sm whitespace-normal badge-info">
          <fbt desc="Relief fraud controls: household the actions apply to">
            Target: <fbt:param name="household">{household.name}</fbt:param>
          </fbt>
        </span>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          className="max-sm:min-h-11"
          onClick={() =>
            onPreview({
              label: fbs(
                [
                  'XLS-70 CredentialDelete (revoke eligibility) → ',
                  fbs.param('household', household.name),
                ],
                'Relief tx preview label: revoke a household’s eligibility credential',
              ),
              tx: revokeCredentialTx({
                credentialTypeHex: ELIGIBILITY_TYPE,
                issuer: credentialIssuer,
                subject: household.wallet,
              }),
            })
          }
          size="xs"
          variant="outline"
        >
          <fbt desc="Relief button: revoke eligibility credential">
            Revoke credential (CredentialDelete)
          </fbt>
        </Button>
        <Button
          className="max-sm:min-h-11"
          onClick={() =>
            onPreview({
              label: fbs(
                ['Agreed refund (Payment + Refund Memo) → ', fbs.param('donor', donor.title)],
                'Relief tx preview label: voluntary refund back to a donor',
              ),
              tx: refundPaymentTx({
                account: household.wallet,
                amount: rlusdAmount(100, issuer),
                destination: donor.wallet,
                originalTxHash: '0'.repeat(64),
                reason: '重複受給の自主返還',
              }),
            })
          }
          size="xs"
          variant="soft"
        >
          <fbt desc="Relief button: build a voluntary refund transaction">
            Build voluntary refund transaction
          </fbt>
        </Button>
      </div>
      {auth.user?.staff ? <RevokeProxy /> : null}
    </Card>
  );
}
