import { type ComponentProps, lazy, Suspense } from 'react';
import Card from '../../ui/Card.tsx';
import { FlowTable, Guestbook } from '../../ui/Ledger.tsx';
import LedgerState, { LedgerError, LedgerLoading } from '../../ui/LedgerState.tsx';
import Senbazuru, { Crane, KiganRecordButton } from '../../ui/Senbazuru.tsx';
import type { Flow } from '../../xrpl/ledger.ts';
import type { CranesTabMode } from '../campaignView.ts';
import type { CampaignRecord } from '../campaignViews.ts';
import { citeChoices, type SpendingPayout } from '../payout.ts';
import { cranesOf } from '../stats.ts';
import AccountControl from './AccountControl.tsx';
import { CampaignUpdates, ReportsGuard } from './CampaignOverviewCards.tsx';
import MoneyTrail from './MoneyTrail.tsx';
import OfflineLedgerNote from './OfflineLedgerNote.tsx';
import SenbazuruBox from './SenbazuruBox.tsx';
import { PayeeLabelForm, SpendingReportForm } from './SpendingTimeline.tsx';
// Both are heavy and only useful once the ledger has answered.

const FlowGraph = lazy(() => import('./FlowGraph.tsx'));

export const LedgerTab = ({
  account,
  flows,
  labels,
  loadMore,
  openedAt,
  read,
  rlusd,
}: {
  account: string;
  flows: Array<Flow>;
  labels: Map<string, string>;
  loadMore: (() => void) | null;
  openedAt: number;
  read: ComponentProps<typeof LedgerState>['read'];
  rlusd: ComponentProps<typeof FlowTable>['rlusd'];
}) => (
  <>
    <Card title={<fbt desc="Campaign: ledger heading">Every transaction</fbt>}>
      <LedgerState read={read} rows={5}>
        {() => <FlowTable flows={flows} labels={labels} openedAt={openedAt} rlusd={rlusd} />}
      </LedgerState>
      {loadMore ? (
        <button className="btn w-fit btn-outline btn-sm" onClick={loadMore} type="button">
          <fbt desc="Campaign: load older transactions from the index">Show older transactions</fbt>
        </button>
      ) : null}
    </Card>
    <Card title={<fbt desc="Campaign: account control heading">Keys that can move this money</fbt>}>
      <AccountControl account={account} />
    </Card>
  </>
);

export const CranesTab = ({
  bookError,
  campaign,
  cranes,
  donations,
  kiganCranes,
  mine,
  mode,
  onKiganRecorded,
  onRetry,
}: {
  bookError: ComponentProps<typeof LedgerError>['error'] | null;
  campaign: CampaignRecord;
  cranes: ReturnType<typeof cranesOf>;
  donations: Array<Flow>;
  kiganCranes: ComponentProps<typeof KiganRecordButton>['cranes'] | null;
  mine: string | null;
  mode: CranesTabMode;
  onKiganRecorded: () => void;
  onRetry: ComponentProps<typeof LedgerError>['onRetry'];
}) => {
  if (mode === 'error' && bookError !== null) {
    return (
      <Card>
        <LedgerError error={bookError} onRetry={onRetry} />
      </Card>
    );
  }
  if (mode === 'loading') {
    return (
      <Card>
        <LedgerLoading rows={4} />
      </Card>
    );
  }
  if (mode === 'offline') {
    return (
      <Card>
        <OfflineLedgerNote />
      </Card>
    );
  }
  if (mode === 'hidden') {
    return null;
  }
  if (mode === 'empty') {
    return (
      <Card>
        <div className="flex flex-col items-center gap-2 py-2 text-center">
          <Crane className="h-8 w-12" color="var(--color-primary)" />
          <p className="font-medium">
            <fbt desc="Campaign: empty state before the first gift">
              No cranes yet. Be the first to fold one.
            </fbt>
          </p>
          <a className="link text-sm" href="#donate">
            <fbt desc="Campaign: empty state link up to the donate form">Fold the first crane</fbt>
          </a>
        </div>
      </Card>
    );
  }
  return (
    <div className="grid gap-6 lg:grid-cols-[3fr_2fr]">
      <Card title={<fbt desc="Campaign: thousand cranes heading">Thousand cranes</fbt>}>
        <Senbazuru count={cranes.length} donations={cranes} mine={mine} />
        {kiganCranes ? (
          <KiganRecordButton
            account={campaign.account}
            campaign={campaign.id}
            cranes={kiganCranes}
            onRecorded={onKiganRecorded}
          />
        ) : null}
      </Card>
      <Card title={<fbt desc="Campaign: guestbook heading">Guestbook</fbt>}>
        <Guestbook donations={donations} />
      </Card>
    </div>
  );
};

export const MoneyTab = ({
  campaign,
  flows,
  isOrganizer,
  labels,
  onSaved,
  payouts,
  read,
}: {
  campaign: CampaignRecord;
  flows: Array<Flow>;
  isOrganizer: boolean;
  labels: Map<string, string>;
  onSaved: () => void;
  payouts: Array<SpendingPayout>;
  read: ComponentProps<typeof LedgerState>['read'];
}) => (
  <>
    <Card title={<fbt desc="Campaign: money trail heading">Where the money went</fbt>}>
      <LedgerState read={read}>{() => <MoneyTrail flows={flows} labels={labels} />}</LedgerState>
    </Card>
    <Card title={<fbt desc="Campaign: spending timeline heading">Spending reports</fbt>}>
      <LedgerState read={read} rows={3}>
        {() => (
          <ReportsGuard>
            <CampaignUpdates
              box={campaign.account}
              campaignId={campaign.id}
              labels={labels}
              organizer={
                isOrganizer
                  ? (cited) => (
                      <div className="grid gap-6 border-t border-base-300 pt-4 lg:grid-cols-2">
                        <div className="flex flex-col gap-2">
                          <h3 className="font-medium">
                            <fbt desc="Campaign: post report heading">Post a spending report</fbt>
                          </h3>
                          <SpendingReportForm
                            campaignId={campaign.id}
                            payouts={citeChoices(payouts, cited)}
                          />
                        </div>
                        <div className="flex flex-col gap-2">
                          <h3 className="font-medium">
                            <fbt desc="Campaign: payee label heading">Name a payee</fbt>
                          </h3>
                          <PayeeLabelForm
                            campaignId={campaign.id}
                            labels={labels}
                            onSaved={onSaved}
                            payouts={payouts}
                          />
                        </div>
                      </div>
                    )
                  : null
              }
              payouts={payouts}
              thanks={
                <div className="flex flex-col gap-3 border-t border-base-300 pt-4">
                  <h3 className="font-medium">
                    <fbt desc="Campaign: thank-you crane heading, shown once the box has reported">
                      Thank-you crane
                    </fbt>
                  </h3>
                  <SenbazuruBox boxAccount={campaign.account} campaignId={campaign.id} />
                </div>
              }
              updates={campaign.updates}
            />
          </ReportsGuard>
        )}
      </LedgerState>
    </Card>
    <Card title={<fbt desc="Campaign: flow graph heading">Trace the money</fbt>}>
      <LedgerState read={read} rows={4}>
        {() => (
          <Suspense fallback={<LedgerLoading rows={4} />}>
            <FlowGraph account={campaign.account} flows={flows} />
          </Suspense>
        )}
      </LedgerState>
    </Card>
  </>
);
