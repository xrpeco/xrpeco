import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { Siren } from 'lucide-react';
import { parseAsStringLiteral, useQueryState } from 'nuqs';
import { useState } from 'react';
import CounterResidence from '../src/demo/CounterResidence.tsx';
import {
  DISASTER_ZONES,
  DONOR_LAYERS,
  MOCK_HOUSEHOLDS,
  TESTNET_RLUSD_SCALE,
  RELIEF_ISSUER,
  RELIEF_SCENARIO,
  TOKYO,
  YEN_PER_RLUSD,
} from '../src/demo/scenario.ts';
import type { SharedData } from '../src/lib/shared.ts';
import useTask from '../src/lib/useTask.ts';
import { evaluateEligibility, summarizeDonorFlows } from '../src/relief/engine.ts';
import { attestationView, attestedTier } from '../src/relief/oracle.ts';
import { eligibleZoneCount, reliefTotals } from '../src/relief/totals.ts';
import AccessibleClaimsCard from '../src/relief/ui/AccessibleClaimsCard.tsx';
import DamageMap from '../src/relief/ui/DamageMap.tsx';
import DonorFlowCard from '../src/relief/ui/DonorFlowCard.tsx';
import EscrowMonitor from '../src/relief/ui/EscrowMonitor.tsx';
import LawBasisCard from '../src/relief/ui/LawBasisCard.tsx';
import { usePublishedOracle } from '../src/relief/ui/OracleCard.tsx';
import ReliefFraudControls from '../src/relief/ui/ReliefFraudControls.tsx';
import ReliefStats from '../src/relief/ui/ReliefStats.tsx';
import ReliefStepsCard from '../src/relief/ui/ReliefStepsCard.tsx';
import useReliefActions from '../src/relief/ui/useReliefActions.ts';
import useReliefLedger from '../src/relief/ui/useReliefLedger.ts';
import Card from '../src/ui/Card.tsx';
import CopyText from '../src/ui/CopyText.tsx';
import IssuerTrust from '../src/ui/IssuerTrust.tsx';
import Section from '../src/ui/Section.tsx';
import { useSend } from '../src/xrpl/send.ts';
import { useWallet } from '../src/xrpl/walletStore.ts';

export default function ReliefPage() {
  const donors = DONOR_LAYERS;
  const households = MOCK_HOUSEHOLDS;
  const scenario = RELIEF_SCENARIO;

  const wallet = useWallet();
  const { auth } = useShared<SharedData>();
  const { send } = useSend();
  const { error: sendError, pending: sending, run: runSend } = useTask();

  // In the URL (?household=hh-sato) so a shared link, and the agent reading the page, see the same household.
  const [selectedHouseholdId, setSelectedHouseholdId] = useQueryState(
    'household',
    parseAsStringLiteral(households.map((hh) => hh.id))
      .withDefault(households[0].id)
      .withOptions({ clearOnDefault: false }),
  );

  const zones = DISASTER_ZONES;
  // The monitor rows that read claim codes render only after the ledger loads, so the server's empty start never shows.
  const {
    ledger,
    liveGrants: rawGrants,
    loadError,
    nowUnix,
    refresh: refreshLedger,
  } = useReliefLedger();
  const { oracle, reload: reloadOracle } = usePublishedOracle();

  // Re-localize display labels client-side: /api/relief-ledger runs on the Worker with its default locale, so mapping
  // by donorId / householdId keeps tables and diagrams in the visitor's active language.
  const liveGrants = rawGrants.map((grant) => {
    const donor = donors.find((item) => item.id === grant.donorId);
    const household = households.find((item) => item.id === grant.householdId);
    const zone = household ? zones.find((item) => item.id === household.zoneId) : undefined;

    return {
      ...grant,
      donorTitle: donor?.title ?? grant.donorTitle,
      householdName: household?.name ?? grant.householdName,
      useRestriction: donor?.useRestriction ?? grant.useRestriction,
      zoneName: zone?.name ?? grant.zoneName,
    };
  });

  // Off: the scenario's seconds, so a demo shows the return. On: each donor's own 7 to 30 days.
  const [fullTerm, setFullTerm] = useState(false);
  // A second grant to someone already paid is refused unless staff ask for it (drills run twice, corrections).
  const [again, setAgain] = useState(false);

  const donorFlows = summarizeDonorFlows(liveGrants, donors);

  const selectedHousehold = households.find((hh) => hh.id === selectedHouseholdId) ?? households[0];
  const selectedZone = zones.find((z) => z.id === selectedHousehold.zoneId) ?? zones[0];

  // The international grant as the server sizes it: by the ward's severity tier in the published attestation, 0 until
  // one is read.
  const wardTier = attestedTier(
    oracle === null || oracle === 'failed' ? null : oracle.attestation,
    selectedZone.id,
  );
  const evaluation = evaluateEligibility(
    selectedHousehold,
    selectedZone,
    donors,
    fullTerm,
    wardTier,
  );

  const {
    claimCodes,
    claimGrant,
    cosignReloads,
    createEscrowsForSelected,
    createTopUp,
    fetchClaimCode,
    issueAftershock,
    issueCredential,
    issuedCredentials,
    lastHashes,
    lastTxHash,
    lastTxPreview,
    lastReturn,
    monitorError,
    reclaimAllExpired,
    returnWithWallet,
    setLastHashes,
    setLastTxPreview,
    submitRlusdTrustLine,
  } = useReliefActions({
    again,
    evaluation,
    fullTerm,
    household: selectedHousehold,
    refreshLedger,
    rlusdIssuer: scenario.rlusdIssuer,
    runSend,
    send,
    wallet,
  });

  const { activeCount, expiredReadyCount, totalClaimed, totalEscrowed, totalReclaimed } =
    reliefTotals(donorFlows, liveGrants);

  return (
    <Section
      title={
        <fbt desc="Relief page heading, without the ledger's technical name">
          Disaster relief money with a deadline (RLUSD)
        </fbt>
      }
    >
      <div className="flex flex-col gap-6">
        <div className="alert alert-soft alert-info">
          <Siren aria-hidden className="size-5 shrink-0" />
          <div className="flex flex-col gap-1 text-sm">
            <p className="font-semibold">
              {scenario.title} — {scenario.magnitude} / {scenario.maxIntensity} (
              {scenario.epicenter})
            </p>
            <p className="text-base-content/80">
              <fbt desc="Relief intro: what the ledger enforces in this demo and what the server does">
                With XRPL{' '}
                <span className="font-mono font-semibold">RLUSD TokenEscrow (XLS-85)</span> and{' '}
                <span className="font-mono font-semibold">XLS-70 Credentials</span>, the ledger
                itself enforces that a grant pays only its household, only before its deadline, and
                after it can only go back to the donor (<span className="font-mono">
                  EscrowCancel
                </span>, which anyone may send). Who is eligible and how much follows the statutes
                and each donor’s published rule, worked out by this app. In this demo the server
                signs for the households and aid organizations and pays their fees; credentials need
                a second staff member’s approval, and anyone can return an expired escrow from their
                own wallet.
              </fbt>
            </p>
          </div>
        </div>

        {/* First on the page: judges open /relief from the public link. Not a table, so the statute table stays the
            page's first table (tools/demo/record.ts films it). */}
        <DamageMap
          wards={
            oracle !== null && oracle !== 'failed' && oracle.attestation !== null
              ? (attestationView(oracle.attestation)?.wards ?? null)
              : null
          }
          household={{
            grants: evaluation.grants
              .filter((grant) => grant.eligible)
              .map((grant) => ({ rlusd: grant.amountRlusd, title: grant.donorTitle })),
            id: selectedHousehold.id,
            name: selectedHousehold.name,
            totalRlusd: evaluation.totalRlusd,
            zoneId: selectedHousehold.zoneId,
          }}
          zones={zones}
        />

        <ul className="steps steps-vertical w-full text-sm sm:steps-horizontal">
          <li className="step step-primary">
            <a className="inline-flex min-h-11 link items-center link-hover" href="#eligibility">
              <fbt desc="Relief steps overview: judging layer 1, statute rules and the XLS-70 eligibility credential">
                Layer 1 · Verified eligibility
              </fbt>
            </a>
          </li>
          <li className="step step-primary">
            <a className="inline-flex min-h-11 link items-center link-hover" href="#rules">
              <fbt desc="Relief steps overview: judging layer 2, conditional RLUSD escrows and their claims">
                Layer 2 · Programmable disbursement
              </fbt>
            </a>
          </li>
          <li className="step step-primary">
            <a className="inline-flex min-h-11 link items-center link-hover" href="#donors">
              <fbt desc="Relief steps overview: judging layer 3, one escrow per donor layer">
                Layer 3 · Layered donor flows
              </fbt>
            </a>
          </li>
          <li className="step step-primary">
            <a className="inline-flex min-h-11 link items-center link-hover" href="#monitor">
              <fbt desc="Relief steps overview: judging layer 4, escrows past their deadline go back to the donor">
                Layer 4 · Expiry and reversion
              </fbt>
            </a>
          </li>
        </ul>

        <ReliefStats
          activeCount={activeCount}
          donorCount={donors.length}
          eligibleZones={eligibleZoneCount(zones, TOKYO)}
          expiredReadyCount={expiredReadyCount}
          issuer={scenario.rlusdIssuer}
          totalClaimed={totalClaimed}
          totalEscrowed={totalEscrowed}
          totalReclaimed={totalReclaimed}
        />

        <AccessibleClaimsCard />

        <IssuerTrust address={RELIEF_ISSUER} />

        {/* Stacked: the statute table needs the full width; side by side it scrolled sideways and hid two columns. */}
        <div className="flex flex-col gap-6">
          <LawBasisCard
            eventCode={scenario.eventCode}
            oracle={oracle}
            prefecture={TOKYO}
            reports={ledger?.reports ?? null}
            selectedZoneId={selectedZone.id}
            zones={zones}
          />
          <ReliefStepsCard
            again={again}
            auth={auth}
            cosignReloads={cosignReloads}
            createEscrowsForSelected={createEscrowsForSelected}
            createTopUp={createTopUp}
            donors={donors}
            evaluation={evaluation}
            fullTerm={fullTerm}
            households={households}
            issueAftershock={issueAftershock}
            issueCredential={issueCredential}
            issuedCredentials={issuedCredentials}
            lastHashes={lastHashes}
            lastTxHash={lastTxHash}
            ledger={ledger}
            refreshLedger={refreshLedger}
            rlusdScale={TESTNET_RLUSD_SCALE}
            selectedHousehold={selectedHousehold}
            yenPerRlusd={YEN_PER_RLUSD}
            send={send}
            sendError={sendError}
            sending={sending}
            setAgain={setAgain}
            setFullTerm={setFullTerm}
            setLastHashes={setLastHashes}
            setSelectedHouseholdId={(id) => void setSelectedHouseholdId(id)}
            submitRlusdTrustLine={submitRlusdTrustLine}
            wallet={wallet}
          />
        </div>

        <DonorFlowCard donors={donors} flows={donorFlows} grants={liveGrants} zones={zones} />

        <EscrowMonitor
          again={again}
          claimCodes={claimCodes}
          claimGrant={claimGrant}
          expiredReadyCount={expiredReadyCount}
          fetchClaimCode={fetchClaimCode}
          grants={liveGrants}
          hasWallet={wallet !== null}
          households={households}
          lastReturn={lastReturn}
          ledger={ledger}
          loadError={loadError}
          monitorError={monitorError}
          nowUnix={nowUnix}
          onRefresh={refreshLedger}
          oracle={oracle}
          reclaimAllExpired={reclaimAllExpired}
          reloadOracle={reloadOracle}
          returnWithWallet={returnWithWallet}
          rlusdScale={TESTNET_RLUSD_SCALE}
          runSend={runSend}
          sending={sending}
        />

        <ReliefFraudControls
          credentialIssuer={RELIEF_ISSUER}
          donor={donors[0]}
          household={selectedHousehold}
          issuer={scenario.rlusdIssuer}
          onPreview={setLastTxPreview}
        />

        {lastTxPreview ? (
          <Card>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-display text-sm font-semibold">
                <fbt desc="Relief: heading of the generated transaction preview, followed by its label">
                  Generated XRPL transaction (xrp-dev/codec compatible):
                </fbt>{' '}
                {lastTxPreview.label}
              </h3>
              <CopyText
                label={fbs(
                  'Transaction JSON',
                  'Relief: copy field label for the last transaction preview',
                )}
                text={JSON.stringify(lastTxPreview.tx, null, 2)}
              />
            </div>
            <pre className="max-h-72 overflow-auto rounded-box bg-base-200 p-3 font-mono text-xs">
              {JSON.stringify(lastTxPreview.tx, null, 2)}
            </pre>
          </Card>
        ) : null}

        {auth.user?.staff ? <CounterResidence /> : null}
      </div>
    </Section>
  );
}
