import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { Fingerprint, ShieldCheck, Sparkles } from 'lucide-react';
import cx from '../../lib/cx.tsx';
import type { SharedData } from '../../lib/shared.ts';
import useTask from '../../lib/useTask.ts';
import { Button, WRAP_LABEL } from '../../ui/Button.tsx';
import Card from '../../ui/Card.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import { NO_ZOOM } from '../../ui/Input.tsx';
import { useSend } from '../../xrpl/send.ts';
import { useWallet } from '../../xrpl/walletStore.ts';
import {
  homeDamageLabel,
  rebuildPlanLabel,
  testnetLockTotal,
  topUpEventOf,
  type EligibilityResult,
} from '../engine.ts';
import type { DonorLayer, Household } from '../types.ts';
import ReliefCosign from './ReliefCosign.tsx';
import { STACKED_TABLE, explorerTx, formatTerm, type LedgerView } from './reliefView.ts';

type Auth = ReturnType<typeof useShared<SharedData>>['auth'];

/** Layers 1 and 2 of /relief: the household picked, its credential, the escrows for each donor layer, and the signing. */
export default function ReliefStepsCard({
  again,
  auth,
  cosignReloads,
  createEscrowsForSelected,
  createTopUp,
  donors,
  evaluation,
  fullTerm,
  households,
  issueAftershock,
  issueCredential,
  issuedCredentials,
  lastHashes,
  lastTxHash,
  ledger,
  refreshLedger,
  rlusdScale,
  yenPerRlusd,
  selectedHousehold,
  send,
  sendError,
  sending,
  setAgain,
  setFullTerm,
  setLastHashes,
  setSelectedHouseholdId,
  submitRlusdTrustLine,
  wallet,
}: {
  again: boolean;
  auth: Auth;
  cosignReloads: number;
  createEscrowsForSelected: () => void;
  createTopUp: () => void;
  donors: ReadonlyArray<DonorLayer>;
  evaluation: EligibilityResult;
  fullTerm: boolean;
  households: ReadonlyArray<Household>;
  issueAftershock: () => void;
  issueCredential: () => void;
  issuedCredentials: Record<string, true>;
  lastHashes: { hashes: Array<string>; label: string } | null;
  lastTxHash: string | null;
  ledger: LedgerView | null;
  refreshLedger: () => void;
  rlusdScale: number;
  /** The yen rate amounts are converted at (src/demo/scenario.ts). */
  yenPerRlusd: number;
  selectedHousehold: Household;
  send: ReturnType<typeof useSend>['send'];
  sendError: ReturnType<typeof useTask>['error'];
  sending: boolean;
  setAgain: (value: boolean) => void;
  setFullTerm: (value: boolean) => void;
  setLastHashes: (value: { hashes: Array<string>; label: string } | null) => void;
  setSelectedHouseholdId: (id: string) => void;
  submitRlusdTrustLine: () => void;
  wallet: ReturnType<typeof useWallet>;
}) {
  return (
    <Card id="rules">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 font-display text-lg font-semibold">
          <Fingerprint aria-hidden className="size-5 text-secondary" />
          <fbt desc="Relief card heading: municipal registry match and benefit rules">
            Layer 2 · Programmable disbursement: municipal match bridge → benefit rules engine
          </fbt>
        </h2>
        <span className="badge h-auto badge-soft py-0.5 text-left badge-sm whitespace-normal badge-secondary">
          <fbt desc="Relief badge: personal data stays private, only hashes are matched">
            PII private · hash match
          </fbt>
        </span>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <HouseholdPicker
          households={households}
          selectedHousehold={selectedHousehold}
          setSelectedHouseholdId={setSelectedHouseholdId}
        />
        <ExpiryOptions
          again={again}
          donors={donors}
          fullTerm={fullTerm}
          paid={hasClaimed(ledger, selectedHousehold.id)}
          setAgain={setAgain}
          setFullTerm={setFullTerm}
        />
      </div>

      <HouseholdDetails evaluation={evaluation} selectedHousehold={selectedHousehold} />

      <EligibilityBox evaluation={evaluation} rlusdScale={rlusdScale} yenPerRlusd={yenPerRlusd} />

      <GrantsTable evaluation={evaluation} />

      <ActionButtons
        auth={auth}
        createEscrowsForSelected={createEscrowsForSelected}
        createTopUp={createTopUp}
        evaluation={evaluation}
        issueAftershock={issueAftershock}
        issueCredential={issueCredential}
        issuedCredentials={issuedCredentials}
        sending={sending}
        selectedHousehold={selectedHousehold}
        submitRlusdTrustLine={submitRlusdTrustLine}
        wallet={wallet}
      />
      <p className="text-xs text-base-content/70">
        <fbt desc="Relief note: repeat-disaster steps 3 and 4 and what the ledger enforces versus what this app decides">
          Repeat disaster (on top of the statutory aid, for the household chosen above): the
          aftershock gets its own XLS-70 credential. The ledger allows one credential of each type
          per account, pays the top-up only to that household’s account, and returns it after its
          deadline. That a household holding both credentials gets the top-up is this app’s
          decision, not the ledger’s; Verify re-checks it from the two credentials.
        </fbt>
      </p>
      {!evaluation.eligible ? (
        <p className="text-xs text-base-content/70">
          <fbt desc="Relief: issue and escrow buttons are disabled because no statute or donor criteria pays this household">
            Neither a statute nor any donor’s published criteria pays this household, so credentials
            and escrows cannot be issued.
          </fbt>
        </p>
      ) : null}
      <ErrorText error={sendError} />
      {ledger && !ledger.configured ? (
        <p className="text-xs text-warning">
          <fbt desc="Relief: the server cannot sign, so the steps above are read-only">
            This server has no relief demo accounts, so the steps above cannot send. The monitor
            below still reads the ledger.
          </fbt>
        </p>
      ) : null}
      {lastHashes ? (
        <div className="text-xs">
          <p className="font-semibold">{lastHashes.label}</p>
          <ul className="font-mono">
            {lastHashes.hashes.map((hash) => (
              <li key={hash}>
                <a
                  className="link break-all link-success"
                  href={explorerTx(hash)}
                  rel="noreferrer"
                  target="_blank"
                >
                  {hash}
                </a>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {auth.user?.staff ? (
        <ReliefCosign
          onSent={(hashes) => {
            setLastHashes({
              hashes,
              label: fbs(
                'Approved with the second key (2 of 3) and sent: the credential is on the ledger, followed by the household’s acceptance.',
                'Relief: the co-signed eligibility credential was sent with the steps after it',
              ),
            });
            refreshLedger();
          }}
          reloads={cosignReloads}
          userId={auth.user.id}
        />
      ) : null}
      {lastTxHash ? (
        <p className="font-mono text-xs break-all text-success">
          <fbt desc="Relief: label before the submitted Testnet transaction hash">
            Testnet transaction hash: <fbt:param name="hash">{lastTxHash}</fbt:param>
          </fbt>
        </p>
      ) : null}
    </Card>
  );
}

// The server refuses a second grant only after one was claimed (src/relief/ledger.ts hasClaimedGrant): open or returned
// grants do not count, and neither do aftershock top-ups.
export const hasClaimed = (ledger: LedgerView | null, householdId: string) =>
  (ledger?.grants ?? []).some(
    (grant) =>
      grant.status === 'claimed' &&
      grant.householdId === householdId &&
      topUpEventOf(grant.memo) === null,
  );

function HouseholdPicker({
  households,
  selectedHousehold,
  setSelectedHouseholdId,
}: {
  households: ReadonlyArray<Household>;
  selectedHousehold: Household;
  setSelectedHouseholdId: (id: string) => void;
}) {
  return (
    <fieldset className="fieldset min-w-0">
      <legend className="fieldset-legend text-xs font-medium">
        <fbt desc="Relief: household profile select label">Choose a household profile</fbt>
      </legend>
      <select
        aria-label={fbs('Choose a household profile', 'Relief: household profile select label')}
        className={cx('select w-full sm:select-sm', NO_ZOOM)}
        onChange={(e) => setSelectedHouseholdId(e.target.value)}
        value={selectedHousehold.id}
      >
        {households.map((hh) => (
          <option key={hh.id} value={hh.id}>
            {hh.name}
          </option>
        ))}
      </select>
    </fieldset>
  );
}

function ExpiryOptions({
  again,
  donors,
  fullTerm,
  paid,
  setAgain,
  setFullTerm,
}: {
  again: boolean;
  donors: ReadonlyArray<DonorLayer>;
  fullTerm: boolean;
  /** The selected household already claimed a grant in this disaster; only then can staff ask for another. */
  paid: boolean;
  setAgain: (value: boolean) => void;
  setFullTerm: (value: boolean) => void;
}) {
  return (
    <div className="flex flex-col justify-end gap-1 text-xs text-base-content/70">
      <span className="font-medium text-base-content">
        <fbt desc="Relief: heading for each donor's own demo expiry window">
          Each donor’s own expiry (real CancelAfter on testnet)
        </fbt>
      </span>
      <span className="font-mono">
        {donors
          .map(
            (donor) =>
              `${donor.roleLabel} ${formatTerm(fullTerm ? donor.defaultTermSeconds : donor.demoTermSeconds)}`,
          )
          .join(' · ')}
      </span>
      <label className="flex min-h-11 cursor-pointer items-center gap-2 sm:min-h-0">
        <input
          checked={fullTerm}
          className="checkbox checkbox-sm"
          onChange={(event) => setFullTerm(event.target.checked)}
          type="checkbox"
        />
        <span>
          <fbt desc="Relief: checkbox that locks the escrows for the donors' real terms of days instead of the demo's seconds">
            Lock for the full term (days). The donors’ RLUSD stays locked until then.
          </fbt>
        </span>
      </label>
      {paid ? (
        <label className="flex min-h-11 cursor-pointer items-center gap-2 sm:min-h-0">
          <input
            checked={again}
            className="checkbox checkbox-sm"
            onChange={(event) => setAgain(event.target.checked)}
            type="checkbox"
          />
          <span>
            <fbt desc="Relief: checkbox that allows a second grant to a household already paid in this disaster">
              Pay again (this household already received a grant).
            </fbt>
          </span>
        </label>
      ) : null}
    </div>
  );
}

function HouseholdDetails({
  evaluation,
  selectedHousehold,
}: {
  evaluation: EligibilityResult;
  selectedHousehold: Household;
}) {
  return (
    <details className="collapse-arrow collapse border border-base-300 bg-base-200/60 text-xs">
      <summary className="collapse-title min-h-0 py-3 font-semibold text-base-content">
        {selectedHousehold.demoRole}
      </summary>
      <dl className="collapse-content grid grid-cols-1 gap-x-4 gap-y-1.5 font-mono sm:grid-cols-[auto_1fr]">
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: municipal resident code used for the match">
            Municipal resident code (match source)
          </fbt>
        </dt>
        <dd>{selectedHousehold.mockGovId}</dd>
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: the unkeyed resident ID hash, which stays off the ledger">
            Resident ID hash (kept off the ledger)
          </fbt>
        </dt>
        <dd className="truncate" title={evaluation.govIdHash}>
          {evaluation.govIdHash.slice(0, 20)}…
        </dd>
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: whether the ID hash is in the municipal resident register">
            Resident register match
          </fbt>
        </dt>
        <dd>
          {evaluation.registered ? (
            <span className="badge badge-soft badge-sm badge-success">
              <fbt desc="Relief register match result: the hash is in the register">OK</fbt>
            </span>
          ) : (
            <span className="badge badge-soft badge-sm badge-error">
              <fbt desc="Relief register match result: the hash is not in the register">
                No match
              </fbt>
            </span>
          )}
        </dd>
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: household size">Household size</fbt>
        </dt>
        <dd>
          <fbt desc="Relief household details: number of people in the household">
            <fbt:plural count={selectedHousehold.householdSize} many="people" showCount="yes">
              person
            </fbt:plural>
          </fbt>
        </dd>
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: damage class on the disaster certificate the municipality issued">
            Disaster certificate (罹災証明書)
          </fbt>
        </dt>
        <dd>{homeDamageLabel(selectedHousehold.damage)}</dd>
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: how the household says it will rebuild">
            Rebuild plan
          </fbt>
        </dt>
        <dd>{rebuildPlanLabel(selectedHousehold.plan)}</dd>
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: the household's amount under Article 3 of the Support Act, in yen">
            Support Act, Article 3
          </fbt>
        </dt>
        <dd>¥{evaluation.statuteYen.toLocaleString('ja-JP')}</dd>
        <dt className="text-base-content/70">
          <fbt desc="Relief household details: wallet that receives the aid">Receiving wallet</fbt>
        </dt>
        <dd className="min-w-0 break-all">{selectedHousehold.wallet}</dd>
      </dl>
    </details>
  );
}

export function EligibilityBox({
  evaluation,
  rlusdScale,
  yenPerRlusd,
}: {
  evaluation: EligibilityResult;
  rlusdScale: number;
  yenPerRlusd: number;
}) {
  return (
    <div
      className={cx(
        'rounded-box border p-3 text-sm',
        evaluation.eligible ? 'border-success/40 bg-success/10' : 'border-error/40 bg-error/10',
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-semibold">
          {evaluation.eligible ? (
            <fbt desc="Relief: household is eligible">Eligible (XLS-70 can be issued)</fbt>
          ) : (
            <fbt desc="Relief: household is not eligible">Not eligible (wrong payout blocked)</fbt>
          )}
        </span>
        <span className="font-mono text-lg font-bold tabular-nums">
          {evaluation.totalRlusd.toLocaleString()} RLUSD
        </span>
      </div>
      <p className="mt-1 text-xs text-base-content/80">{evaluation.reason}</p>
      <p className="mt-1 font-mono text-xs text-base-content/70">
        <fbt desc="Relief: the most one evaluation pays this household across every donor; param is the ceiling in yen">
          Household ceiling: ¥<fbt:param name="cap">
            {evaluation.capYen.toLocaleString('ja-JP')}
          </fbt:param>{' '}
          across every donor, the Support Act’s highest amount (Article 3; three quarters for one
          person). No rule pays past it.
        </fbt>
      </p>
      <p className="mt-1 font-mono text-xs text-base-content/70">
        <fbt desc="Relief: how yen amounts become RLUSD; param is yen per RLUSD">
          1 RLUSD = 1 USD = <fbt:param name="rate">{yenPerRlusd}</fbt:param> yen (Minister of
          Finance’s published rate for December 2026).
        </fbt>
      </p>
      {evaluation.eligible ? (
        <p className="mt-1 font-mono text-xs text-base-content/70">
          <fbt desc="Relief: the testnet escrow locks a fraction of the rule amount; params are the scale and the locked amount">
            Testnet escrows lock 1/<fbt:param name="scale">{rlusdScale}</fbt:param> of this,{' '}
            <fbt:param name="locked">{testnetLockTotal(evaluation.grants)}</fbt:param> RLUSD,
            because the testnet faucet gives 100 RLUSD per claim.
          </fbt>
        </p>
      ) : null}
    </div>
  );
}

function GrantsTable({ evaluation }: { evaluation: EligibilityResult }) {
  const grantColumn = fbs('Grant', 'Relief table header: amount granted');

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
      <table className={cx('table table-xs', STACKED_TABLE)}>
        <thead>
          <tr className="bg-base-200/70">
            <th>
              <fbt desc="Relief table header: donor layer">Donor layer</fbt>
            </th>
            <th>
              <fbt desc="Relief table header: eligibility decision and how the amount was worked out">
                Decision and breakdown
              </fbt>
            </th>
            <th className="text-right">{grantColumn}</th>
          </tr>
        </thead>
        <tbody>
          {evaluation.grants.map((grant) => (
            <tr className="transition-colors hover:bg-base-200/50" key={grant.donorId}>
              <td className="min-w-24 font-medium">{grant.donorTitle}</td>
              <td className="min-w-32 text-xs text-base-content/80">{grant.reason}</td>
              <td
                className="text-right font-mono font-semibold whitespace-nowrap tabular-nums"
                data-label={grantColumn}
              >
                {grant.eligible ? (
                  <>
                    <div>¥{grant.amountYen.toLocaleString('ja-JP')}</div>
                    <div className="text-[11px] font-normal text-base-content/70">
                      {grant.amountRlusd.toLocaleString()} RLUSD · {formatTerm(grant.termSeconds)}
                    </div>
                  </>
                ) : (
                  '—'
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function ActionButtons({
  auth,
  createEscrowsForSelected,
  createTopUp,
  evaluation,
  issueAftershock,
  issueCredential,
  issuedCredentials,
  sending,
  selectedHousehold,
  submitRlusdTrustLine,
  wallet,
}: {
  auth: Auth;
  createEscrowsForSelected: () => void;
  createTopUp: () => void;
  evaluation: EligibilityResult;
  issueAftershock: () => void;
  issueCredential: () => void;
  issuedCredentials: Record<string, true>;
  sending: boolean;
  selectedHousehold: Household;
  submitRlusdTrustLine: () => void;
  wallet: ReturnType<typeof useWallet>;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {auth.user?.staff ? (
        <>
          <Button
            className={WRAP_LABEL}
            disabled={!evaluation.eligible}
            onClick={issueCredential}
            size="sm"
            variant="outline"
          >
            <ShieldCheck aria-hidden className="size-4" />
            {issuedCredentials[selectedHousehold.id] ? (
              <fbt desc="Relief button: credential already issued">XLS-70 credential issued</fbt>
            ) : (
              <fbt desc="Relief button step 1: issue eligibility credential">
                1. Issue XLS-70 eligibility credential
              </fbt>
            )}
          </Button>
          <Button
            className={WRAP_LABEL}
            disabled={!evaluation.eligible}
            onClick={createEscrowsForSelected}
            size="sm"
          >
            <Sparkles aria-hidden className="size-4" />
            <fbt desc="Relief button step 2: create escrows for every donor layer">
              2. Set up multi-layer RLUSD escrows
            </fbt>
          </Button>
          <Button
            className={WRAP_LABEL}
            disabled={!evaluation.eligible}
            onClick={issueAftershock}
            size="sm"
            variant="outline"
          >
            <ShieldCheck aria-hidden className="size-4" />
            <fbt desc="Relief button step 3: issue the aftershock's eligibility credential">
              3. Aftershock: issue the second credential
            </fbt>
          </Button>
          <Button
            className={WRAP_LABEL}
            disabled={!evaluation.eligible}
            onClick={createTopUp}
            size="sm"
          >
            <Sparkles aria-hidden className="size-4" />
            <fbt desc="Relief button step 4: create the repeat-disaster top-up escrow">
              4. Create the repeat-disaster top-up
            </fbt>
          </Button>
        </>
      ) : (
        <p className="text-xs text-base-content/70">
          <fbt desc="Relief: steps 1 to 4 sign with the municipality's and donors' keys, so only relief staff see them">
            Steps 1 to 4 sign with the municipality’s and the donors’ keys, so only relief staff can
            run them.
          </fbt>
        </p>
      )}
      {wallet ? (
        <Button
          className={WRAP_LABEL}
          disabled={sending}
          onClick={submitRlusdTrustLine}
          size="sm"
          variant="ghost"
        >
          <fbt desc="Relief button: send RLUSD TrustSet on testnet">
            Send RLUSD TrustSet on Testnet
          </fbt>
        </Button>
      ) : null}
    </div>
  );
}
