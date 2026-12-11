import { Link } from '@void/react';
import { fbs } from 'fbtee';
import { CheckCircle2, RotateCcw, ShieldCheck } from 'lucide-react';
import { Fragment } from 'react';
import * as v from 'valibot';
import { fetch as fetchRoute } from 'void/client';
import cx from '../../lib/cx.tsx';
import { SOURCE_NAME, SOURCE_URL } from '../../lib/source.ts';
import { Button, WRAP_LABEL } from '../../ui/Button.tsx';
import useLedger from '../../xrpl/useLedger.ts';
import { topUpEventOf, type LedgerGrant } from '../engine.ts';
import { escrowRowAction } from '../escrowRowAction.ts';
import { escrowWindow } from '../escrowWindow.ts';
import type { OracleVerification } from '../oracle.ts';
import type { Household } from '../types.ts';
import type { GrantVerification } from '../verify.ts';
import {
  STACKED_TABLE,
  STATUS_CLASS,
  explorerTx,
  formatCountdown,
  statusLabel,
} from './reliefView.ts';

/**
 * Verify's result for one escrow: the public rules, then the damage oracle once its published attestation is read
 * (undefined while it loads, 'unreadable' when it could not be).
 */
export type Verification = GrantVerification & { oracle?: OracleVerification | 'unreadable' };

type TableProps = {
  claimCodes: Record<string, string>;
  claimGrant: (grant: LedgerGrant) => void;
  fetchClaimCode: (grant: LedgerGrant) => void;
  hasWallet: boolean;
  households: ReadonlyArray<Household>;
  loading?: boolean;
  nowUnix: number;
  reclaimAllExpired: () => void;
  returnWithWallet: (grant: LedgerGrant) => void;
  rows: ReadonlyArray<LedgerGrant>;
  sending: boolean;
  verification: (grant: LedgerGrant) => Verification | undefined;
  verify: (grant: LedgerGrant) => void;
};

// Only the field the monitor reads; the route's typed output is not inferred.
const receiptBook = v.object({ receipts: v.array(v.object({ escrow: v.string() })) });

// Each is the column header on a wide screen and the cell's own label on a phone (STACKED_TABLE).
const columns = () => ({
  amount: fbs('Amount', 'Relief escrow monitor header: amount'),
  status: fbs('Status', 'Relief escrow monitor header: status'),
  timeLeft: fbs('Time left', 'Relief escrow monitor header: time left before expiry'),
});

export default function EscrowMonitorTable(props: TableProps) {
  // The grants that have a receipt NFT, from the same book /api/relief-receipts serves: a grant whose receipt was never
  // minted gets no link to an empty list. Read again when a grant is added.
  const read = useLedger(
    () =>
      fetchRoute('/api/relief-receipts', { query: {} }).then(
        (body: unknown) =>
          new Set(v.parse(receiptBook, body).receipts.map((receipt) => receipt.escrow)),
      ),
    `relief-receipts:${props.rows.length}`,
  );
  const receipts: ReadonlySet<string> = read.status === 'ready' ? read.data : new Set();
  const column = columns();

  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={fbs(
        'Scrollable area',
        'Scroll region label: a wide table or row that scrolls sideways',
      )}
      className="overflow-x-auto rounded-box border border-base-300 bg-base-100"
    >
      <table className={cx('table table-sm', STACKED_TABLE)}>
        <thead>
          <tr className="bg-base-200/70">
            <th className="min-w-44">
              <fbt desc="Relief escrow monitor header: household / zone">Household / zone</fbt>
            </th>
            <th className="min-w-40">
              <fbt desc="Relief table header: donor layer">Donor layer</fbt>
            </th>
            <th className="text-right whitespace-nowrap">{column.amount}</th>
            <th className="whitespace-nowrap">{column.timeLeft}</th>
            <th className="whitespace-nowrap">{column.status}</th>
            <th className="text-right whitespace-nowrap">
              <fbt desc="Relief escrow monitor header: actions">Actions</fbt>
            </th>
          </tr>
        </thead>
        <tbody>
          {props.rows.length === 0 ? (
            <tr>
              <td className="text-xs text-base-content/70" colSpan={6}>
                {props.loading ? (
                  <fbt desc="Relief escrow monitor: initial fetch from the XRPL ledger is still in flight">
                    Reading escrows from the XRPL ledger…
                  </fbt>
                ) : (
                  <fbt desc="Relief escrow monitor: nothing on the ledger yet">
                    No relief escrows on the ledger yet. Issue a credential and set up escrows
                    above.
                  </fbt>
                )}
              </td>
            </tr>
          ) : null}
          {props.rows.map((grant) => (
            <EscrowMonitorRow grant={grant} key={grant.id} receipts={receipts} {...props} />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EscrowMonitorRow(
  props: TableProps & { grant: LedgerGrant; receipts: ReadonlySet<string> },
) {
  const { grant, nowUnix, sending, claimCodes, households } = props;
  const column = columns();
  const remaining = grant.cancelAfterUnix - nowUnix;
  const verification = props.verification(grant);
  const action = escrowRowAction({
    elderlyOrLowSignal:
      households.find((hh) => hh.id === grant.householdId)?.elderlyOrLowSignal ?? false,
    grant,
    hasClaimCode: Boolean(claimCodes[grant.createHash]),
    hasWallet: props.hasWallet,
  });

  return (
    <Fragment>
      <tr className="transition-colors hover:bg-base-200/50">
        <td className="min-w-44">
          <div className="font-medium">{grant.householdName}</div>
          <div className="text-xs text-base-content/70">{grant.zoneName}</div>
        </td>
        <td className="min-w-40">
          <div className="text-xs font-medium">
            {topUpEventOf(grant.memo) === null ? (
              grant.donorTitle
            ) : (
              <Fragment>
                <fbt desc="Relief escrow row label: repeat-disaster top-up from the international pool, paid on top of the statutory aid">
                  Repeat-disaster top-up (international relief fund, on top of the statutory aid)
                </fbt>
                <div className="font-normal text-base-content/70">
                  <fbt desc="Relief escrow row note: the ledger allows one credential per event; the app decides the top-up">
                    The ledger allows one credential per event. The app, not the ledger, decides
                    this top-up from the two credentials on it (Verify re-checks it).
                  </fbt>
                </div>
              </Fragment>
            )}
          </div>
          <a
            className="link font-mono text-xs whitespace-nowrap text-base-content/70"
            href={explorerTx(grant.createHash)}
            rel="noreferrer"
            target="_blank"
          >
            Seq #{grant.sequence}
          </a>
          {props.receipts.has(grant.createHash) ? (
            <a
              className="ms-2 link text-xs text-base-content/70"
              href={`/api/relief-receipts?escrow=${grant.createHash}`}
              rel="noreferrer"
              target="_blank"
            >
              <fbt desc="Relief escrow row link: this grant's living receipt NFT (state and history) as JSON">
                Receipt
              </fbt>
            </a>
          ) : null}
          <div>
            <Button
              className="mt-1 max-sm:min-h-11"
              onClick={() => props.verify(grant)}
              size="xs"
              variant="ghost"
            >
              <ShieldCheck aria-hidden className="size-3.5" />
              <fbt desc="Relief button: rebuild this escrow from the public rules and compare it with the ledger">
                Verify
              </fbt>
            </Button>
          </div>
        </td>
        <td
          className="text-right font-mono font-semibold whitespace-nowrap tabular-nums"
          data-label={column.amount}
        >
          {grant.lockedRlusd} RLUSD
        </td>
        <td
          className="font-mono text-xs whitespace-nowrap tabular-nums"
          data-label={column.timeLeft}
        >
          {grant.status === 'claimed' ? (
            fbs('Received', 'Relief escrow monitor: time left cell once claimed')
          ) : grant.status === 'reclaimed' ? (
            fbs('Returned', 'Relief escrow monitor: time left cell once returned')
          ) : (
            <div className="flex items-center gap-2">
              <span>{formatCountdown(remaining)}</span>
              <EscrowWindowMeter grant={grant} nowUnix={nowUnix} />
            </div>
          )}
        </td>
        <td className="whitespace-nowrap" data-label={column.status}>
          <span className={STATUS_CLASS[grant.status]}>{statusLabel(grant.status)}</span>
        </td>
        <td className="text-right">
          <RowAction
            action={action}
            claimGrant={props.claimGrant}
            fetchClaimCode={props.fetchClaimCode}
            grant={grant}
            reclaimAllExpired={props.reclaimAllExpired}
            returnWithWallet={props.returnWithWallet}
            sending={sending}
          />
        </td>
      </tr>
      {verification ? <EscrowVerification verification={verification} /> : null}
    </Fragment>
  );
}

function RowAction({
  action,
  claimGrant,
  fetchClaimCode,
  grant,
  reclaimAllExpired,
  returnWithWallet,
  sending,
}: {
  action: ReturnType<typeof escrowRowAction>;
  claimGrant: TableProps['claimGrant'];
  fetchClaimCode: TableProps['fetchClaimCode'];
  grant: LedgerGrant;
  reclaimAllExpired: TableProps['reclaimAllExpired'];
  returnWithWallet: TableProps['returnWithWallet'];
  sending: boolean;
}) {
  switch (action) {
    case 'proxy-claim':
      return (
        <Button
          className="max-sm:min-h-11"
          disabled={sending}
          onClick={() => claimGrant(grant)}
          size="xs"
          variant="soft"
        >
          <ShieldCheck aria-hidden className="size-3.5" />
          <fbt desc="Relief button: an accredited proxy claims for the household">
            Claim via proxy
          </fbt>
        </Button>
      );
    case 'claim':
      return (
        <Button
          className="max-sm:min-h-11"
          disabled={sending}
          onClick={() => claimGrant(grant)}
          size="xs"
          variant="soft"
        >
          <CheckCircle2 aria-hidden className="size-3.5" />
          <fbt desc="Relief button: claim an escrow for the household">Claim</fbt>
        </Button>
      );
    case 'fetch-code':
      return (
        <Button
          className="max-sm:min-h-11"
          disabled={sending}
          onClick={() => fetchClaimCode(grant)}
          size="xs"
          variant="ghost"
        >
          <fbt desc="Relief button: fetch the claim code of an escrow made in another browser, worked out again by the server">
            Fetch the claim code
          </fbt>
        </Button>
      );
    case 'return':
      return (
        <div className="flex flex-col items-start gap-1 sm:min-w-44 sm:items-end">
          <Button
            className={WRAP_LABEL}
            disabled={sending}
            onClick={() => returnWithWallet(grant)}
            size="xs"
            variant="outline"
          >
            <RotateCcw aria-hidden className="size-3.5" />
            <fbt desc="Relief button: return an expired escrow with the visitor's own wallet, which signs EscrowCancel">
              Return it with my wallet
            </fbt>
          </Button>
          <KeeperReturn disabled={sending} onClick={reclaimAllExpired} />
        </div>
      );
    case 'connect-wallet':
      return (
        <div className="flex flex-col items-start gap-1 sm:min-w-44 sm:items-end">
          <Link
            className={`btn btn-outline font-medium btn-xs ${WRAP_LABEL}`}
            href="/wallet?next=/relief"
          >
            <fbt desc="Relief button: create a wallet so the visitor can return an expired escrow">
              Make a wallet to return it
            </fbt>
          </Link>
          <KeeperReturn disabled={sending} onClick={reclaimAllExpired} />
        </div>
      );
    case 'view-tx':
      return grant.settleHash ? (
        <a
          className="link text-xs"
          href={explorerTx(grant.settleHash)}
          rel="noreferrer"
          target="_blank"
        >
          <fbt desc="Relief: link to the transaction that closed the escrow">Done (view tx)</fbt>
        </a>
      ) : null;
    default:
      return null;
  }
}

/**
 * How much of the escrow window is left, from the ledger close time of its EscrowCreate to CancelAfter. Without that
 * time it shows only whether the escrow is still open, never a made-up ratio.
 */
function EscrowWindowMeter({ grant, nowUnix }: { grant: LedgerGrant; nowUnix: number }) {
  const state =
    grant.status === 'expired_ready'
      ? ({ kind: 'expired' } as const)
      : escrowWindow(grant, nowUnix);

  const text =
    state.kind === 'active'
      ? fbs(
          [fbs.param('percent', state.remainingPercent), '% of the escrow window left'],
          'Relief escrow monitor: share of the window between creation and CancelAfter still left; param is a whole percent',
        )
      : state.kind === 'expired'
        ? statusLabel('expired_ready')
        : statusLabel('escrowed');

  return (
    <span className="tooltip tooltip-top inline-flex items-center" data-tip={text}>
      {state.kind === 'unknown' ? (
        <span aria-label={text} className="status status-primary" role="img" tabIndex={0} />
      ) : (
        <progress
          aria-label={text}
          className={cx(
            'progress h-1.5 w-12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-base-content',
            state.kind === 'expired' ? 'progress-warning' : 'progress-primary',
          )}
          max={100}
          tabIndex={0}
          value={state.kind === 'expired' ? 100 : state.remainingPercent}
        />
      )}
    </span>
  );
}

function KeeperReturn({ disabled, onClick }: { disabled: boolean; onClick: () => void }) {
  return (
    <Button className={WRAP_LABEL} disabled={disabled} onClick={onClick} size="xs" variant="ghost">
      <fbt desc="Relief button: ask the keeper to return every expired escrow; the server pays the fee">
        Ask the keeper to send it (the server pays the fee)
      </fbt>
    </Button>
  );
}

function EscrowVerification({ verification }: { verification: Verification }) {
  return (
    <tr>
      <td className="bg-base-200/50" colSpan={6}>
        <div className="flex flex-col gap-1 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={cx(
                'badge badge-sm',
                {
                  DIVERGED: 'badge-error',
                  EARLIER_SCALE: 'badge-warning',
                  PASS: 'badge-success',
                }[verification.verdict],
              )}
            >
              {verification.verdict}
            </span>
            <span className="text-base-content/70">
              <fbt desc="Relief verify: what was compared and where to verify directly from a ledger node; the param is the source repository address">
                Rebuilt from the public rules and compared with the escrow record read via this
                app’s API. To verify directly from an XRPL node without this server, run{' '}
                <code className="font-mono">tools/audit.ts</code> from the source code at{' '}
                <fbt:param name="repository">
                  <a className="link" href={SOURCE_URL} rel="noreferrer" target="_blank">
                    {SOURCE_NAME}
                  </a>
                </fbt:param>{' '}
                (see{' '}
                <Link className="link" href="/status">
                  /status
                </Link>
                ).
              </fbt>
            </span>
          </div>
          <ul className="font-mono">
            {verification.checks.map((check) => (
              <li className={check.ok ? 'text-success' : 'text-error'} key={check.field}>
                {check.ok
                  ? '✓ PASS'
                  : verification.verdict === 'EARLIER_SCALE'
                    ? '△ EARLIER_SCALE'
                    : '✗ DIVERGED'}{' '}
                {check.field === 'credentials' ? (
                  <fbt desc="Relief verify check: a repeat-disaster top-up's household holds both its eligibility credentials on the ledger">
                    both eligibility credentials on the ledger
                  </fbt>
                ) : (
                  check.field
                )}
                {check.ok ? null : (
                  <span className="break-all">
                    {' '}
                    <fbt desc="Relief verify: a mismatch; params are the value the rules give and the value on the ledger">
                      rules: <fbt:param name="expected">{check.expected}</fbt:param> / ledger:{' '}
                      <fbt:param name="actual">{check.actual}</fbt:param>
                    </fbt>
                  </span>
                )}
              </li>
            ))}
          </ul>
          {verification.oracle === undefined ? null : (
            <OracleVerificationRows oracle={verification.oracle} />
          )}
        </div>
      </td>
    </tr>
  );
}

// A recomputed ward list is kilobytes of JSON; the row shows its start, tools/audit.ts writes it whole.
const clip = (text: string) => (text.length > 160 ? `${text.slice(0, 160)}…` : text);

// The damage oracle's part of Verify (src/relief/oracle.ts verifyOracle), under the rules' checks.
function OracleVerificationRows({ oracle }: { oracle: OracleVerification | 'unreadable' }) {
  const verdict = oracle === 'unreadable' ? null : oracle.verdict;

  return (
    <div className="flex flex-col gap-1 border-t border-base-300 pt-1">
      <div className="flex flex-wrap items-center gap-2">
        <span
          className={cx(
            'badge badge-sm',
            verdict === 'PASS'
              ? 'badge-success'
              : verdict === 'DIVERGED'
                ? 'badge-error'
                : 'badge-ghost',
          )}
        >
          {verdict === null ? '—' : verdict === 'NOT_RECORDED' ? 'NOT RECORDED' : verdict}
        </span>
        <span className="text-base-content/70">
          {verdict === null ? (
            <fbt desc="Relief verify: the AI damage oracle's published attestation could not be read">
              AI damage oracle: its published attestation could not be read.
            </fbt>
          ) : verdict === 'NOT_RECORDED' ? (
            <fbt desc="Relief verify: the grant was made before the AI damage oracle, so its memo names no attestation">
              AI damage oracle: this grant was made before the oracle, so its memo names no
              attestation.
            </fbt>
          ) : (
            <fbt desc="Relief verify: what is checked for the AI damage oracle">
              AI damage oracle: the memo’s attestation hash, and the attestation recomputed from its
              own text with the published code.
            </fbt>
          )}
        </span>
      </div>
      {oracle === 'unreadable' || oracle.checks.length === 0 ? null : (
        <ul className="font-mono">
          {oracle.checks.map((check, index) => (
            <li
              className={check.ok ? 'text-success' : 'text-error'}
              // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- two checks share the field 'request' (src/relief/oracle.ts checkAttestation)
              key={`${check.field}-${index}`}
            >
              {check.ok ? '✓ PASS' : '✗ DIVERGED'} {check.field}
              {check.ok ? null : (
                <span className="break-all">
                  {' '}
                  <fbt desc="Relief verify: an AI damage oracle mismatch; params are the value expected and the value found">
                    expected: <fbt:param name="expected">{clip(check.expected)}</fbt:param> / found:{' '}
                    <fbt:param name="actual">{clip(check.actual)}</fbt:param>
                  </fbt>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {oracle !== 'unreadable' &&
      oracle.verdict === 'PASS' &&
      oracle.agreement?.agrees === false ? (
        <p className="text-base-content/70">
          <fbt desc="Relief verify: a note, not a failed check: the AI damage oracle's counts give the grant's ward other statute grounds than the municipal tally, which decides the payout; params are both grounds">
            Note: the AI’s counts give this ward other statute grounds (AI:{' '}
            <fbt:param name="ai">{oracle.agreement.ai}</fbt:param>, municipal tally:{' '}
            <fbt:param name="tally">{oracle.agreement.tally}</fbt:param>). The tally decides the
            payout, so this is not a failed check.
          </fbt>
        </p>
      ) : null}
    </div>
  );
}
