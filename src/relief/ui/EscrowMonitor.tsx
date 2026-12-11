import { Link } from '@void/react';
import { AlertTriangle, CheckCircle2, Clock, Info, RotateCcw } from 'lucide-react';
import { useState } from 'react';
import { Button } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import type { LedgerGrant } from '../engine.ts';
import type { Household } from '../types.ts';
import { verifyGrant, verifyGrantOracle } from '../verify.ts';
import EscrowMonitorTable, { type Verification } from './EscrowMonitorTable.tsx';
import type { OracleRead } from './OracleCard.tsx';
import { type LedgerView, STATUS_CLASS, explorerTx, statusLabel } from './reliefView.ts';
import type { ReturnOutcome } from './useReliefActions.ts';

/** Layer 4 of /relief: every escrow with its countdown, claim, return and Verify, read from the ledger. */
export default function EscrowMonitor({
  again,
  claimCodes,
  claimGrant,
  expiredReadyCount,
  fetchClaimCode,
  grants,
  hasWallet,
  households,
  lastReturn,
  ledger,
  loadError = false,
  monitorError = null,
  nowUnix,
  onRefresh,
  oracle,
  reclaimAllExpired,
  reloadOracle,
  returnWithWallet,
  rlusdScale,
  runSend,
  sending,
}: {
  again: boolean;
  claimCodes: Record<string, string>;
  claimGrant: (grant: LedgerGrant) => void;
  expiredReadyCount: number;
  fetchClaimCode: (grant: LedgerGrant) => void;
  grants: ReadonlyArray<LedgerGrant>;
  hasWallet: boolean;
  households: ReadonlyArray<Household>;
  /** The last return pressed here (a row's wallet return or the keeper), shown above the table until the next one. */
  lastReturn: ReturnOutcome | null;
  ledger: LedgerView | null;
  loadError?: boolean;
  monitorError?: string | null;
  nowUnix: number;
  onRefresh?: () => void;
  /** GET /api/relief-oracle, read once by the page; Verify checks each grant's memo against it. */
  oracle: OracleRead;
  reclaimAllExpired: () => void;
  reloadOracle: () => void;
  returnWithWallet: (grant: LedgerGrant) => void;
  /** How many times smaller the testnet amounts are than the rules' (the faucet gives 100 RLUSD a claim). */
  rlusdScale: number;
  runSend: (task: () => Promise<void>) => void;
  sending: boolean;
}) {
  // Escrows whose Verify was pressed. Each is recomputed from the public rules (src/relief/verify.ts) against the
  // attestation the page read, which a tiered grant's amount needs, and the damage oracle (src/relief/oracle.ts
  // verifyOracle) is checked once it is there.
  const [verified, setVerified] = useState<ReadonlySet<string>>(() => new Set());

  const verify = (grant: LedgerGrant) => {
    setVerified((prev) => new Set(prev).add(grant.id));

    if (oracle === 'failed') {
      reloadOracle();
    }
  };

  const verification = (grant: LedgerGrant): Verification | undefined => {
    if (!verified.has(grant.id)) {
      return undefined;
    }

    const attestation = oracle === null || oracle === 'failed' ? null : oracle.attestation;
    const rules = verifyGrant(grant, attestation);

    if (oracle === null) {
      return rules;
    }

    return {
      ...rules,
      oracle:
        oracle === 'failed' ? 'unreadable' : verifyGrantOracle({ attestation, memo: grant.memo }),
    };
  };

  const open = grants.filter(
    (grant) => grant.status === 'escrowed' || grant.status === 'expired_ready',
  );
  const settled = grants.filter(
    (grant) => grant.status === 'claimed' || grant.status === 'reclaimed',
  );

  const table = (rows: ReadonlyArray<LedgerGrant>) => (
    <EscrowMonitorTable
      claimCodes={claimCodes}
      claimGrant={claimGrant}
      fetchClaimCode={fetchClaimCode}
      hasWallet={hasWallet}
      households={households}
      loading={ledger === null}
      nowUnix={nowUnix}
      reclaimAllExpired={reclaimAllExpired}
      returnWithWallet={returnWithWallet}
      rows={rows}
      sending={sending}
      verification={verification}
      verify={verify}
    />
  );

  return (
    <Card id="monitor">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 font-display text-lg font-semibold">
            <Clock aria-hidden className="size-5 text-warning" />
            <fbt desc="Relief card heading: escrow monitor">
              Layer 4 · Expiry and reversion: time-bound escrow monitor
            </fbt>
          </h2>
          <p className="text-xs text-base-content/70">
            <fbt desc="Relief escrow monitor: the expiry is enforced by the ledger and returned by a job">
              Expiry runs on the ledger’s own clock: after CancelAfter it refuses EscrowFinish. A
              job returns an expired escrow about 1 to 2 minutes after its deadline; anyone can
              return one sooner from their own wallet. Amounts below are what the ledger locks (rule
              amount ÷ <fbt:param name="scale">{rlusdScale}</fbt:param> on testnet).
            </fbt>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            className="max-sm:min-h-11"
            disabled={expiredReadyCount === 0}
            onClick={reclaimAllExpired}
            size="sm"
          >
            <RotateCcw aria-hidden className="size-4" />
            <fbt desc="Relief button: return every expired escrow">
              Return all expired (<fbt:param name="count">{expiredReadyCount}</fbt:param>)
            </fbt>
          </Button>
        </div>
      </div>
      {loadError ? (
        <div className="mt-4 alert alert-soft text-sm alert-warning" role="alert">
          <AlertTriangle aria-hidden className="size-5 shrink-0" />
          <span className="flex-1">
            <fbt desc="Relief escrow monitor: ledger poll timed out or failed; showing previous data">
              Could not refresh the escrow list from the ledger. Showing the last loaded data.
            </fbt>
          </span>
          {onRefresh ? (
            <Button onClick={onRefresh} size="sm" variant="outline">
              <fbt desc="Relief escrow monitor: retry button after a failed poll">Try again</fbt>
            </Button>
          ) : null}
        </div>
      ) : null}
      {monitorError ? (
        <div className="mt-4">
          <ErrorText error={monitorError} />
        </div>
      ) : null}
      {lastReturn ? (
        <div className="mt-4">
          <ReturnBanner outcome={lastReturn} />
        </div>
      ) : null}
      {ledger && !ledger.complete ? (
        <p className="mt-4 text-xs text-base-content/70" role="note">
          <fbt desc="Relief escrow monitor: the list holds only the newest part of the donors' history">
            Every open escrow is listed. Claimed and returned ones come from the donors’ newest
            ledger history only, so older ones are not shown or counted here.
          </fbt>
        </p>
      ) : null}
      {open.length > 0 || settled.length === 0 ? table(open) : null}
      {settled.length > 0 ? (
        <details className="collapse-arrow collapse border border-base-300">
          <summary className="collapse-title flex min-h-0 flex-wrap items-center gap-2 py-3 [&_.badge]:h-auto [&_.badge]:whitespace-normal">
            {(['claimed', 'reclaimed'] as const).map((status) => {
              const count = settled.filter((grant) => grant.status === status).length;

              return count === 0 ? null : (
                <span className={STATUS_CLASS[status]} key={status}>
                  {statusLabel(status)}
                  <span className="font-mono tabular-nums">{count}</span>
                </span>
              );
            })}
          </summary>
          <div className="collapse-content">{table(settled)}</div>
        </details>
      ) : null}
    </Card>
  );
}

export function ReturnBanner({ outcome }: { outcome: ReturnOutcome }) {
  if ('keeper' in outcome) {
    return <KeeperBanner outcome={outcome} />;
  }

  if ('hash' in outcome) {
    return (
      <div className="alert alert-soft text-sm alert-success" role="status">
        <CheckCircle2 aria-hidden className="size-5 shrink-0" />
        <div className="flex min-w-0 flex-col gap-1">
          <p>
            <fbt desc="Relief return banner: the visitor's own wallet sent EscrowCancel and the RLUSD went back to the donor">
              Your wallet returned <fbt:param name="household">{outcome.label}</fbt:param>’s escrow
              to the donor.
            </fbt>
          </p>
          <a
            className="link font-mono text-xs break-all"
            href={explorerTx(outcome.hash)}
            rel="noreferrer"
            target="_blank"
          >
            {outcome.hash}
          </a>
        </div>
      </div>
    );
  }

  if (outcome.failure === 'already-returned') {
    return (
      <div className="alert alert-soft text-sm alert-info" role="status">
        <Info aria-hidden className="size-5 shrink-0" />
        <p>
          <fbt desc="Relief return banner: someone else returned this escrow first, so nothing was sent">
            Someone already returned this one: the RLUSD is back with the donor.
          </fbt>
        </p>
      </div>
    );
  }

  if (outcome.failure === 'too-early') {
    return (
      <div className="alert alert-soft text-sm alert-warning" role="alert">
        <AlertTriangle aria-hidden className="size-5 shrink-0" />
        <p>
          <fbt desc="Relief return error: the ledger's clock has not passed the escrow's deadline yet">
            The ledger’s clock has not passed the deadline yet. Press again in a few seconds.
          </fbt>
        </p>
      </div>
    );
  }

  if (outcome.failure === 'no-xrp') {
    return (
      <div className="alert alert-soft text-sm alert-warning" role="alert">
        <AlertTriangle aria-hidden className="size-5 shrink-0" />
        <p>
          <fbt desc="Relief return error: the wallet cannot pay the network fee">
            This wallet has no XRP for the network fee, so it cannot send the return.
          </fbt>{' '}
          <Link className="link" href="/join#step-2">
            <fbt desc="Relief return error: link to the page that gives test XRP">
              Get test XRP on the Try-it page
            </fbt>
          </Link>{' '}
          <fbt desc="Relief return error: after the link, press again">and press again.</fbt>
        </p>
      </div>
    );
  }

  return (
    <div className="alert alert-soft text-sm alert-error" role="alert">
      <AlertTriangle aria-hidden className="size-5 shrink-0" />
      <p>
        <fbt desc="Relief return error: the wallet's return failed; the detail follows">
          Not returned: <fbt:param name="detail">{outcome.detail}</fbt:param>. Press again, or ask
          the keeper to send it.
        </fbt>
      </p>
    </div>
  );
}

function KeeperBanner({ outcome }: { outcome: Extract<ReturnOutcome, { keeper: unknown }> }) {
  if (outcome.keeper === 'pending') {
    return (
      <div className="alert alert-soft text-sm alert-info" role="status">
        <span aria-hidden className="loading loading-sm loading-spinner" />
        <p>
          <fbt desc="Relief return banner: the request to the keeper to return expired escrows is being sent">
            Asking the keeper to return the expired escrows…
          </fbt>
        </p>
      </div>
    );
  }

  if (outcome.keeper === 'sent') {
    return (
      <div className="alert alert-soft text-sm alert-success" role="status">
        <CheckCircle2 aria-hidden className="size-5 shrink-0" />
        <div className="flex min-w-0 flex-col gap-1">
          <p>
            <fbt desc="Relief return banner: the keeper sent EscrowCancel for the expired escrows; param is how many">
              The keeper returned{' '}
              <fbt:plural count={outcome.hashes.length} many="escrows" showCount="yes">
                escrow
              </fbt:plural>{' '}
              to the donors.
            </fbt>
          </p>
          {outcome.hashes.map((hash) => (
            <a
              className="link font-mono text-xs break-all"
              href={explorerTx(hash)}
              key={hash}
              rel="noreferrer"
              target="_blank"
            >
              {hash}
            </a>
          ))}
        </div>
      </div>
    );
  }

  if (outcome.keeper === 'none') {
    return (
      <div className="alert alert-soft text-sm alert-info" role="status">
        <Info aria-hidden className="size-5 shrink-0" />
        <p>
          <fbt desc="Relief return banner: the keeper found nothing to return yet; the automatic job runs about 1 to 2 minutes after the deadline">
            Nothing to return right now: the ledger has not yet passed the deadline, or the escrow
            was already returned. The keeper also returns expired escrows on its own about 1 to 2
            minutes after the deadline, so you can just watch the list update.
          </fbt>
        </p>
      </div>
    );
  }

  return (
    <div className="alert alert-soft text-sm alert-error" role="alert">
      <AlertTriangle aria-hidden className="size-5 shrink-0" />
      <div className="flex min-w-0 flex-col gap-1">
        <p>
          <fbt desc="Relief return error: the keeper's return failed; the detail follows">
            The keeper did not return it: <fbt:param name="detail">{outcome.detail}</fbt:param>.
            Press again in a moment.
          </fbt>
        </p>
        {/* A partly failed batch still returned some escrows: their transactions stay findable. */}
        {(outcome.hashes ?? []).map((hash) => (
          <a
            className="link font-mono text-xs break-all"
            href={explorerTx(hash)}
            key={hash}
            rel="noreferrer"
            target="_blank"
          >
            {hash}
          </a>
        ))}
      </div>
    </div>
  );
}
