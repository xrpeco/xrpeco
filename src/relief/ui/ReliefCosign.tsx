import { fbs } from 'fbtee';
import { KeyRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import * as v from 'valibot';
import { FetchError, fetch as fetchRoute } from 'void/client';
import { errorBody } from '../../lib/formatError.ts';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import { findHousehold } from '../engine.ts';

type CosignRequest = {
  createdBy: string;
  expiresAt: number;
  householdId: string;
  id: string;
  signers: Array<string>;
  tx: { TransactionType?: unknown };
  txHash: string;
};

const refusalText = (code: string | undefined) =>
  code === 'same_staff'
    ? fbs(
        'You asked for this one. A different staff member has to approve it.',
        'Relief co-sign error: the staff member who asked cannot also approve',
      )
    : code === 'cosign_expired'
      ? fbs(
          'This request expired. Issue the credential again to make a new one.',
          'Relief co-sign error: the request waited too long and expired',
        )
      : code === 'cosign_stale'
        ? fbs(
            'The ledger refused this request as signed: another municipality transaction went first, or the network fee rose. Issue the credential again to make a new one.',
            'Relief co-sign error: the signed request can no longer be sent and was closed',
          )
        : code === 'duplicate_signer'
          ? fbs(
              'This key has already signed. A different signer is needed.',
              'Relief co-sign error: the same signer cannot sign twice',
            )
          : fbs(
              'This request could not be signed. Reload the list and try again.',
              'Relief co-sign error: unexpected refusal from the server',
            );

/**
 * The issuer's transactions waiting for a second signature (src/relief/cosign.ts). Rendered only for relief staff
 * (ReliefStepsCard); the route checks again and answers anyone else 401/403.
 */
export default function ReliefCosign({
  onSent,
  reloads,
  userId,
}: {
  onSent: (hashes: Array<string>) => void;
  reloads: number;
  userId: string;
}) {
  const [requests, setRequests] = useState<Array<CosignRequest> | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [approvals, setApprovals] = useState(0);
  const { error, pending, run } = useTask();

  useEffect(() => {
    let ignore = false;
    void fetchRoute('/api/relief-cosign')
      .then(({ requests: next }) => {
        if (!ignore) {
          setRequests(next);
          setNowMs(Date.now());
        }
      })
      .catch(() => !ignore && setRequests(null));

    return () => {
      ignore = true;
    };
  }, [reloads, approvals]);

  // Nothing waits before the issuer has a SignerList; a refusal still shows.
  if (requests === null || (requests.length === 0 && !error)) {
    return null;
  }

  // Promise handlers, not try/catch/finally: the React Compiler cannot compile a component that holds a `finally`.
  const approve = (id: string) =>
    run(() =>
      fetchRoute('/api/relief-cosign', { body: { id }, method: 'POST' })
        .then(
          ({ hashes }) => onSent(hashes),
          (error_: unknown) => {
            if (error_ instanceof FetchError) {
              const parsed = v.safeParse(errorBody, error_.data);
              throw new Error(refusalText(parsed.success ? parsed.output.error : undefined), {
                cause: error_,
              });
            }

            throw error_;
          },
        )
        .finally(() => setApprovals((count) => count + 1)),
    );

  return (
    <section className="flex flex-col gap-2 rounded-box border border-primary/40 bg-base-200/60 p-3">
      <div>
        <h3 className="flex items-center gap-2 text-sm font-semibold">
          <KeyRound aria-hidden className="size-4 text-primary" />
          <fbt desc="Relief card heading: transactions of the municipality waiting for a second staff signature">
            Waiting for a second signature (2 of 3)
          </fbt>
        </h3>
        <p className="text-xs text-base-content/70">
          <fbt desc="Relief co-sign card: why a second staff member must approve">
            The municipality account needs two of its three keys. The server signed when staff
            asked; a different staff member approves here, and only then is it sent.
          </fbt>
        </p>
        <p className="text-xs text-base-content/70">
          <fbt desc="Relief co-sign card: honest limits of the testnet setup">
            Approve only as a different person on your own device: the app cannot tell whether two
            staff accounts belong to one person. On testnet all three keys come from the server’s
            demo seed, so this is a two-person procedure, not keys held apart.
          </fbt>
        </p>
      </div>
      <ul className="flex flex-col gap-2">
        {requests.map((request) => {
          const own = request.createdBy === userId;

          return (
            <li
              className="flex flex-wrap items-center justify-between gap-2 rounded-box border border-base-300 p-3 text-sm"
              key={request.id}
            >
              <div className="min-w-0">
                <p className="font-medium">
                  {String(request.tx.TransactionType)} ·{' '}
                  {findHousehold(request.householdId)?.name ?? request.householdId}
                </p>
                <p className="truncate font-mono text-[11px] text-base-content/70">
                  {request.txHash}
                </p>
                <p className="text-xs text-base-content/70">
                  <fbt desc="Relief co-sign request: signatures so far out of two, and minutes until it expires">
                    <fbt:param name="signed">{request.signers.length}</fbt:param> of 2 signed ·
                    expires in{' '}
                    <fbt:param name="minutes">
                      {Math.max(0, Math.ceil((request.expiresAt - nowMs) / 60_000))}
                    </fbt:param>{' '}
                    min
                  </fbt>
                </p>
              </div>
              <Button
                className="max-sm:min-h-11"
                disabled={own || pending}
                onClick={() => approve(request.id)}
                size="sm"
                title={
                  own
                    ? fbs(
                        'You asked for this one; a different staff member approves it.',
                        'Relief co-sign button hint: the asker cannot approve their own request',
                      )
                    : undefined
                }
              >
                <fbt desc="Relief co-sign button: approve with the second key and send">
                  Approve and send
                </fbt>
              </Button>
            </li>
          );
        })}
      </ul>
      <ErrorText error={error} />
    </section>
  );
}
