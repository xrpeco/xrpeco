import { lazy } from 'react';
import { type ComponentProps, Suspense } from 'react';
import type { Props } from '../../../pages/c/[id].server.ts';
import { KindBadge } from '../../ui/CampaignCard.tsx';
import Card from '../../ui/Card.tsx';
import { LedgerLoading } from '../../ui/LedgerState.tsx';
import OrganizerPanel from '../../ui/OrganizerPanel.tsx';
import { PrefectureName } from '../../ui/PrefectureSelect.tsx';
import { KiganBadge } from '../../ui/Senbazuru.tsx';
import VoucherOptIn from '../../ui/VoucherOptIn.tsx';
import type { Flow } from '../../xrpl/ledger.ts';
import { formatXrp } from '../../xrpl/network.ts';
import { msOf } from '../campaignView.ts';
import type { CampaignRecord } from '../campaignViews.ts';
import { isSonae } from '../kind.ts';
import type { Release } from '../release.ts';
import type { GiftStats } from '../stats.ts';
import BonusPanel from './BonusPanel.tsx';
import { GiftFigures, GoalProgress, LedgerFigures } from './CampaignStats.tsx';
import DidBadge from './DidBadge.tsx';
import DomainBadge, { DomainSetup } from './DomainBadge.tsx';
import DonateForm from './DonateForm.tsx';
import SonaePanel from './SonaePanel.tsx';
// Both are heavy and only useful once the ledger has answered.

const FlowChart = lazy(() => import('./FlowChart.tsx'));
const FlowGraph = lazy(() => import('./FlowGraph.tsx'));

export const CampaignHeader = ({
  campaign,
  domainCheck,
  kiganRecord,
  received,
  released,
  siteHosts,
}: {
  campaign: CampaignRecord;
  domainCheck: ComponentProps<typeof DomainBadge>['check'];
  kiganRecord: ComponentProps<typeof KiganBadge>['record'] | null;
  received: bigint | null;
  /** The verifier's release credential on the ledger (src/campaign/release.ts); null until it is read. */
  released: Release;
  siteHosts: Props['siteHosts'];
}) => (
  <header className="flex flex-col gap-2">
    <div className="flex flex-wrap items-center gap-2">
      <KindBadge kind={campaign.kind} />
      {campaign.prefecture ? (
        <span className="badge">
          <PrefectureName name={campaign.prefecture} />
        </span>
      ) : null}
      {released ? (
        <span className="badge badge-soft badge-success">
          <fbt desc="Campaign: released badge">Released</fbt>
          {released.note ? ` · ${released.note}` : ''}
        </span>
      ) : null}
      {campaign.closedAt ? (
        <span className="badge badge-ghost">
          <fbt desc="Campaign: closed badge">Closed</fbt>
        </span>
      ) : null}
      {kiganRecord ? <KiganBadge record={kiganRecord} /> : null}
      <DidBadge campaign={campaign} siteHosts={siteHosts} />
      <DomainBadge check={domainCheck} />
    </div>
    <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{campaign.title}</h1>
    <p className="line-clamp-2 max-w-3xl text-base-content/75">{campaign.description}</p>
    <a className="w-fit link text-sm text-base-content/70" href="#about">
      <fbt desc="Campaign: link down to the full description and details">More about this box</fbt>
    </a>
    <GoalProgress
      deadlineMs={campaign.closedAt ? null : msOf(campaign.deadline)}
      goalDrops={campaign.goalDrops ?? null}
      pledged={campaign.kind === 'SONAE'}
      received={received}
    />
  </header>
);

// The running chart waits for the whole history.
export const FiguresCard = ({
  balance,
  complete,
  flows,
  openedAt,
  paidOut,
  pending,
  received,
  rlusdTotal,
  stats,
}: {
  balance: bigint;
  complete: boolean;
  flows: Array<Flow>;
  openedAt: number;
  paidOut: bigint;
  pending: boolean;
  received: bigint;
  rlusdTotal: bigint;
  stats: GiftStats;
}) => (
  <div className="min-w-0 lg:col-start-1">
    <Card title={<fbt desc="Campaign: gift figures heading">In numbers</fbt>}>
      <LedgerFigures
        balance={balance}
        openedAt={openedAt}
        paidOut={paidOut}
        received={received}
        rlusd={rlusdTotal}
      />
      <GiftFigures pending={pending} stats={stats} />
      {/* The running totals start from the oldest row shown, so the chart waits for the whole history. */}
      {complete ? (
        <Suspense fallback={<div aria-hidden className="h-40 w-full skeleton" />}>
          <FlowChart flows={flows} />
        </Suspense>
      ) : null}
    </Card>
  </div>
);

export const DonateCard = ({
  campaign,
  donations,
  ended,
  isOwner,
  onChanged,
  released,
}: {
  campaign: CampaignRecord;
  donations: Array<Flow>;
  ended: boolean;
  isOwner: boolean;
  onChanged: () => void;
  released: Release;
}) =>
  campaign.closedAt ? (
    <Card title={<fbt desc="Campaign: closed box heading">This box is closed</fbt>}>
      <p className="text-sm text-base-content/75">
        <fbt desc="Campaign: a closed box takes no gifts from the page, but its address is still a ledger account; its record stays">
          The organizer closed this box, so you can no longer give from this page. The box is an
          account on the public ledger: money sent straight to its address still arrives and shows
          below. Every gift and payment stays here and on the ledger.
        </fbt>
      </p>
    </Card>
  ) : ended ? (
    <Card
      title={
        <fbt desc="Campaign: heading of a box whose deadline has passed">This box has ended</fbt>
      }
    >
      <p className="text-sm text-base-content/75">
        <fbt desc="Campaign: a box past its deadline takes no gifts from the page, but its address is still a ledger account; its record stays">
          Its deadline has passed, so you can no longer give from this page. The box is an account
          on the public ledger: money sent straight to its address still arrives and shows below.
          Every gift and payment stays here and on the ledger.
        </fbt>
      </p>
    </Card>
  ) : campaign.kind === 'RELIEF' ? (
    <Card title={<fbt desc="Campaign: donate heading">Donate</fbt>}>
      <p className="text-sm text-base-content/75">
        <fbt desc="Campaign: a gift to a donation box is a direct payment that no one approves">
          Your gift goes straight to this box&apos;s account on the public ledger. No one approves
          it on the way.
        </fbt>
      </p>
      <DonateForm campaign={campaign} gifts={donations} onDonated={onChanged} />
    </Card>
  ) : (
    <Card title={<fbt desc="Campaign: disaster fund heading">Pledge box</fbt>}>
      {isSonae(campaign) ? (
        <SonaePanel
          campaign={campaign}
          isOwner={isOwner}
          onChange={onChanged}
          released={released}
        />
      ) : null}
      <BonusPanel
        boxAccount={campaign.account}
        condition={campaign.condition}
        deadlineMs={msOf(campaign.deadline)}
      />
    </Card>
  );

// The traced gift from the `?tx=` link: its line through the box, or a note when it is not in the loaded history.
export const GiftTraceCard = ({
  account,
  flows,
  loading,
  myGift,
}: {
  account: string;
  flows: Array<Flow>;
  loading: boolean;
  myGift: Flow | undefined;
}) => (
  <Card
    id="your-gift"
    title={
      <fbt desc="Campaign: heading of the card that traces the visitor's own gift">
        Your gift in the money flow
      </fbt>
    }
  >
    {loading ? (
      <LedgerLoading rows={2} />
    ) : myGift ? (
      <>
        <p className="text-sm text-base-content/75">
          <fbt desc="Campaign: the visitor's own gift is selected in the money flow below">
            Your <fbt:param name="xrp">{formatXrp(myGift.drops)}</fbt:param> XRP from{' '}
            <fbt:param name="from">
              <span className="font-mono">{myGift.counterparty.slice(0, 8)}…</span>
            </fbt:param>{' '}
            is selected below. Follow its line into this box, then select the box to see whom it
            pays.
          </fbt>
        </p>
        <Suspense fallback={<LedgerLoading rows={4} />}>
          <FlowGraph account={account} flows={flows} highlight={myGift.counterparty} />
        </Suspense>
        <a className="link text-sm link-primary" href="/relief#monitor">
          <fbt desc="Campaign: link from the visitor's traced gift to the relief escrows they can return">
            Next: send an expired relief escrow back to its donor
          </fbt>
        </a>
      </>
    ) : (
      <p className="text-sm text-base-content/70">
        <fbt desc="Campaign: the gift named in the link is not in this box's loaded history (yet)">
          This gift is not in this box’s history yet. It shows here once the ledger lists it.
        </fbt>
      </p>
    )}
  </Card>
);

type OrganizerVoucher = ComponentProps<typeof OrganizerPanel>['voucher'];

export const OwnerTools = ({
  campaign,
  holder,
  isWalletOwner,
  onDomainSet,
  siteHosts,
  voucher,
}: {
  campaign: CampaignRecord;
  holder: string | null;
  isWalletOwner: boolean;
  onDomainSet: ComponentProps<typeof DomainSetup>['onSet'];
  siteHosts: Props['siteHosts'];
  voucher: OrganizerVoucher;
}) =>
  isWalletOwner ? (
    <div className="grid gap-4 lg:grid-cols-2">
      <Card title={<fbt desc="Campaign: organizer heading">Vouchers and credentials</fbt>}>
        <OrganizerPanel campaign={campaign} siteHosts={siteHosts} voucher={voucher} />
      </Card>
      <Card title={<fbt desc="Campaign: domain setup heading">Verify your domain</fbt>}>
        <DomainSetup account={campaign.account} onSet={onDomainSet} />
      </Card>
    </div>
  ) : holder && voucher.status === 'ready' && voucher.data ? (
    <Card>
      <VoucherOptIn holder={holder} voucherId={voucher.data} />
    </Card>
  ) : null;

// Child cards take the record the page reads, so their prop type is taken from this hook.
