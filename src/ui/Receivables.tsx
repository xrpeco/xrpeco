import { fbs } from 'fbtee';
import { Suspense } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { useListView, useRequest, useView, view, type ViewRef } from 'react-fate';
import type { TxJson } from 'xrp-dev/codec';
import {
  type BonusCheck,
  checkCancelTx,
  checkCashTx,
  readBonusChecks,
  readPledges,
  readSentBonusChecks,
  verifyBonus,
} from '../campaign/bonus.ts';
import { hasReceivables, receivables } from '../campaign/receivables.ts';
import type { Campaign } from '../fate/views.ts';
import useTask from '../lib/useTask.ts';
import { OWNER_RESERVE_DROPS } from '../xrpl/account.ts';
import { sendInBatches } from '../xrpl/batch.ts';
import { credentialAcceptTx, readMyCredentials } from '../xrpl/credential.ts';
import { escrowCancelTx, formatEscrowAmount, readEscrows } from '../xrpl/escrow.ts';
import { acceptsTogether, type TrustedIssuers } from '../xrpl/issuers.ts';
import { formatXrp, shortAddress, useClient } from '../xrpl/network.ts';
import { useSend } from '../xrpl/send.ts';
import useLedger from '../xrpl/useLedger.ts';
import { batchFailure } from './batchFailure.ts';
import { Button } from './Button.tsx';
import ErrorText from './ErrorText.tsx';
import { LedgerError } from './LedgerState.tsx';
import { CredentialLabel } from './MyVouchers.tsx';
import useTrustedIssuers from './useTrustedIssuers.ts';

// Who issued a waiting credential, by the role this deployment names it for; anyone else by their short address.
const issuerName = (issuer: string, trusted: TrustedIssuers) =>
  issuer === trusted.relief
    ? fbs('the municipality (mock)', 'Receivables: issuer name, the mock municipality')
    : issuer === trusted.register
      ? fbs('the resident register (mock)', 'Receivables: issuer name, the mock resident register')
      : issuer === trusted.verifier
        ? fbs('xrpeco’s verifier', 'Receivables: issuer name, the xrpeco verifier')
        : shortAddress(issuer);

const BonusBoxView = view<Campaign>()({ condition: true, deadline: true, id: true });

const BonusBoxList = { items: { node: BonusBoxView } };

// The rank the sponsor wrote is checked against the box's public rule: this pledge must be the rank-th earliest
// counting pledge by the deadline. The sponsor's topN is not on the ledger, and a Check at rank r is valid whenever
// topN ≥ r, so r stands in for it.
const BonusVerdictFor = ({
  address,
  box,
  check,
}: {
  address: string;
  box: ViewRef<'Campaign'>;
  check: BonusCheck;
}) => {
  const client = useClient();
  const campaign = useView(BonusBoxView, box);
  const deadlineMs = campaign.deadline == null ? null : new Date(campaign.deadline).getTime();

  const pledges = useLedger(
    deadlineMs === null ? null : () => readPledges(client, check.bonus.box, campaign.condition),
    `${check.bonus.box}:${check.id}`,
  );

  const verified =
    deadlineMs !== null &&
    pledges.status === 'ready' &&
    verifyBonus(address, check.bonus, pledges.data, {
      deadlineUnix: Math.floor(deadlineMs / 1000),
      topN: check.bonus.rank,
    });

  return verified ? (
    <span className="badge badge-soft badge-sm badge-success">
      <fbt desc="Bonus: the check matches the box's public rule">Verified</fbt>
    </span>
  ) : null;
};

const BonusVerdict = ({ address, check }: { address: string; check: BonusCheck }) => {
  const { campaigns } = useRequest({
    campaigns: { args: { accounts: [check.bonus.box], first: 1 }, list: BonusBoxList },
  });

  const [items] = useListView(BonusBoxList, campaigns);
  const node = items[0]?.node;

  return node ? <BonusVerdictFor address={address} box={node} check={check} /> : null;
};

/**
 * Everything waiting on this wallet, in one place: credentials to accept (with the reserve it holds, said first),
 * bonus checks to cash, and its own money to take back (expired escrows, expired uncashed checks and the reserve
 * they hold). Every action is signed with its own passkey, 8 to a Batch. Shows nothing when nothing is waiting.
 * Matching gifts release to the box, so a donor has nothing to take there.
 */

export default function Receivables({ address }: { address: string }) {
  const client = useClient();
  const { send, sendBatch } = useSend();
  const { error, pending, run } = useTask();

  const trusted = useTrustedIssuers();
  const waiting = useLedger(async () => {
    const [checks, credentials, escrows, sponsored] = await Promise.all([
      readBonusChecks(client, address),
      readMyCredentials(client, address),
      readEscrows(client, address, (escrow) => escrow.Account === address),
      readSentBonusChecks(client, address),
    ]);

    return receivables({
      address,
      checks,
      credentials,
      escrows,
      nowUnix: Math.floor(Date.now() / 1000),
      sponsored,
    });
  }, address);

  if (waiting.status === 'error') {
    return <LedgerError error={waiting.error} onRetry={waiting.reload} />;
  }

  if (waiting.status !== 'ready' || !hasReceivables(waiting.data)) {
    return null;
  }

  const { accept, cancelChecks, cancelEscrows, cash } = waiting.data;

  // Only credentials from the issuer their kind belongs to go in one press; anything else (a box's own, or a name
  // someone else copied) is accepted one at a time, with its issuer in view.
  const known = accept.filter((credential) => acceptsTogether(credential, trusted));

  const acceptTx = (credential: (typeof accept)[number]) =>
    credentialAcceptTx({
      issuer: credential.Issuer,
      subject: address,
      type: credential.CredentialType,
    });

  // Independent: one that someone else settled meanwhile never holds back the rest.
  const inBatches = (txs: ReadonlyArray<TxJson>) =>
    run(async () => {
      const { error: thrown, results } = await sendInBatches(sendBatch, txs);

      waiting.reload();

      if (thrown) {
        throw thrown;
      }

      const failure = batchFailure(results, txs.length);

      if (failure) {
        throw failure;
      }
    });

  return (
    <div className="flex flex-col gap-4">
      <h2 className="text-xl font-semibold">
        <fbt desc="Receivables: heading">What you can receive</fbt>
      </h2>

      {accept.length > 0 ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            <fbt desc="Receivables: credentials waiting to be accepted; the param is how many">
              <fbt:param name="count">{accept.length}</fbt:param> credentials are waiting for you to
              accept.
            </fbt>
          </p>
          <ul className="flex flex-col gap-1">
            {accept.map((credential) => {
              const together = acceptsTogether(credential, trusted);
              const issuer = issuerName(credential.Issuer, trusted);

              return (
                <li
                  className="flex flex-wrap items-center gap-3"
                  key={`${credential.Issuer}:${credential.CredentialType}`}
                >
                  <span title={credential.Issuer}>
                    {together ? (
                      <fbt desc="Receivables: a known credential and who issued it">
                        <fbt:param name="kind">
                          <CredentialLabel credential={credential} />
                        </fbt:param>{' '}
                        from <fbt:param name="issuer">{issuer}</fbt:param>
                      </fbt>
                    ) : (
                      <fbt desc="Receivables: a credential of an unknown kind, who issued it, and not to accept it if unrecognised">
                        Unknown certificate{' '}
                        <fbt:param name="kind">
                          <CredentialLabel credential={credential} />
                        </fbt:param>{' '}
                        from <fbt:param name="issuer">{issuer}</fbt:param>. If you do not recognise
                        it, do not accept it.
                      </fbt>
                    )}
                  </span>
                  {together ? null : (
                    <Button
                      disabled={pending}
                      onClick={() => inBatches([acceptTx(credential)])}
                      size="sm"
                      variant="outline"
                    >
                      <fbt desc="Receivables: accept this one credential of an unknown kind">
                        Accept this one
                      </fbt>
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <p className="text-xs text-base-content/70">
            <fbt desc="Receivables: accepting a credential holds a reserve for each; the param is the XRP held for one">
              Accepting sets aside{' '}
              <fbt:param name="reserve">{formatXrp(OWNER_RESERVE_DROPS)}</fbt:param> XRP of your
              balance as a ledger reserve for each one. Delete a credential and it comes back.
            </fbt>
          </p>
          {known.length > 0 ? (
            <div>
              <Button
                disabled={pending}
                onClick={() => inBatches(known.map((credential) => acceptTx(credential)))}
                size="sm"
              >
                <fbt desc="Receivables: accept every waiting credential of a known kind">
                  Accept the known ones
                </fbt>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {cash.map((check) => (
        <div className="flex flex-wrap items-center gap-3 text-sm" key={check.id}>
          <span>
            <fbt desc="Bonus: a bonus check waiting for the donor; params are the amount in XRP and the rank">
              Early-pledge bonus <fbt:param name="xrp">{formatXrp(check.drops)}</fbt:param> XRP (No.{' '}
              <fbt:param name="rank">{check.bonus.rank}</fbt:param>)
            </fbt>
          </span>
          {/* No signal or no such box: say nothing rather than a verdict the reader cannot check. */}
          <ErrorBoundary fallback={null}>
            <Suspense fallback={null}>
              <BonusVerdict address={address} check={check} />
            </Suspense>
          </ErrorBoundary>
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                await send(
                  checkCashTx({ account: address, checkId: check.id, drops: check.drops }),
                );
                waiting.reload();
              })
            }
            size="sm"
          >
            <fbt desc="Bonus: cash the check button">Receive the bonus</fbt>
          </Button>
        </div>
      ))}

      {cancelEscrows.length > 0 ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            <fbt desc="Receivables: own escrows past their cancel time; the param is how many">
              <fbt:param name="count">{cancelEscrows.length}</fbt:param> deposits can be taken back.
            </fbt>
          </p>
          <ul className="flex flex-col gap-1 text-xs">
            {cancelEscrows.map((escrow) => (
              <li className="flex flex-wrap gap-2" key={escrow.sequence}>
                <span className="tabular-nums">{formatEscrowAmount(escrow.Amount, formatXrp)}</span>
                <span className="min-w-0 font-mono break-all">{escrow.Destination}</span>
              </li>
            ))}
          </ul>
          <div>
            <Button
              disabled={pending}
              onClick={() =>
                inBatches(cancelEscrows.map((escrow) => escrowCancelTx(address, escrow)))
              }
              size="sm"
              variant="soft"
            >
              <fbt desc="Receivables: take every expired deposit back">Take them back</fbt>
            </Button>
          </div>
        </div>
      ) : null}

      {cancelChecks.length > 0 ? (
        <div className="flex flex-col gap-2 text-sm">
          <p>
            <fbt desc="Bonus: sponsor's uncashed expired checks; the param is how many">
              <fbt:param name="count">{cancelChecks.length}</fbt:param> Checks were not cashed in
              time.
            </fbt>
          </p>
          <p className="text-xs text-base-content/70">
            <fbt desc="Bonus: cancelling expired checks returns the reserve; the param is the total in XRP">
              Each Check holds a reserve on your account until it is cancelled. Cancelling these
              returns{' '}
              <fbt:param name="reserve">
                {formatXrp(OWNER_RESERVE_DROPS * BigInt(cancelChecks.length))}
              </fbt:param>{' '}
              XRP to you.
            </fbt>
          </p>
          <div>
            <Button
              disabled={pending}
              onClick={() =>
                inBatches(
                  cancelChecks.map((check) =>
                    checkCancelTx({ account: address, checkId: check.id }),
                  ),
                )
              }
              size="sm"
              variant="soft"
            >
              <fbt desc="Bonus: cancel the expired checks">
                Cancel them and get the reserve back
              </fbt>
            </Button>
          </div>
        </div>
      ) : null}
      <ErrorText error={error} />
    </div>
  );
}
