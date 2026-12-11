import { useParams, useRouter, useShared } from '@void/react';
import { fbs } from 'fbtee';
import { useQueryState } from 'nuqs';
import { useEffect, useState } from 'react';
import { useLiveListView, useLiveView, useViews } from 'react-fate';
import {
  campaignEnded,
  campaignFigures,
  cranesTabMode,
  msOf,
  receivedRlusd,
  siteOf,
} from '../../src/campaign/campaignView.ts';
import {
  type CampaignRecord,
  FlowConnectionView,
  FlowView,
  IndexView,
  RlusdFlowConnectionView,
  RlusdFlowView,
  useCampaignRecord,
} from '../../src/campaign/campaignViews.ts';
import { KIGAN_COUNT, readKigan } from '../../src/campaign/kigan.ts';
import { spendingPayouts } from '../../src/campaign/payout.ts';
import { readRelease } from '../../src/campaign/release.ts';
import { cranesOf, giftsSince } from '../../src/campaign/stats.ts';
import BoxVouchers from '../../src/campaign/ui/BoxVouchers.tsx';
// Both are heavy and only useful once the ledger has answered.
import {
  CampaignHeader,
  FiguresCard,
  GiftTraceCard,
  OwnerTools,
} from '../../src/campaign/ui/CampaignDetailCards.tsx';
import {
  AboutCard,
  DonateAside,
  DonateBar,
  IndexNotice,
  SectionTab,
} from '../../src/campaign/ui/CampaignOverviewCards.tsx';
import { CranesTab, LedgerTab, MoneyTab } from '../../src/campaign/ui/CampaignTabs.tsx';
import { useDomainCheck } from '../../src/campaign/ui/DomainBadge.tsx';
import useSonaeHeld from '../../src/campaign/ui/useSonaeHeld.ts';
import useBook, { type Book } from '../../src/campaign/useBook.ts';
import { checkIndex, readLedgerHead, rowFlow, rowRlusdFlow } from '../../src/index/flows.ts';
import type { SharedData } from '../../src/lib/shared.ts';
import useOnline from '../../src/lib/useOnline.ts';
import { BoxStaffPay } from '../../src/ui/Delegation.tsx';
import Section from '../../src/ui/Section.tsx';
import useTrustedIssuers from '../../src/ui/useTrustedIssuers.ts';
import { explorerAccount, useClient, useNetwork } from '../../src/xrpl/network.ts';
import { rlusdIssuer } from '../../src/xrpl/rlusd.ts';
import useAccountWatch from '../../src/xrpl/useAccountWatch.ts';
import useLedger from '../../src/xrpl/useLedger.ts';
import { readCampaignVoucher } from '../../src/xrpl/voucher.ts';
import { useWallet } from '../../src/xrpl/walletStore.ts';
import type { Props } from './[id].server.ts';

// Phones only: after scrolling down to the cranes, the way back to the form is one tap. It hides while the form is
// on screen, and the page leaves room below its last line so the bar never covers anything.

// Indexed boxes paint from the server and read only the ledger's newest page; others read it all here.
const useCampaignLedger = (campaign: CampaignRecord) => {
  const client = useClient();
  const issuer = rlusdIssuer(useNetwork().key);
  const indexed = useLiveView(IndexView, campaign.ledger ?? undefined);
  const index = indexed?.indexedLedger ? indexed : null;
  const [edges = [], loadOlder] = useLiveListView(FlowConnectionView, campaign.flows);
  const flowRefs = edges.map(({ node }) => node);

  const [rlusdEdges = [], loadOlderRlusd] = useLiveListView(
    RlusdFlowConnectionView,
    campaign.rlusdFlows,
  );

  const rlusdRefs = rlusdEdges.map(({ node }) => node);
  const book = useBook(campaign.account, index === null);

  const head = useLedger(
    index ? () => readLedgerHead(client, campaign.account, issuer) : null,
    `${campaign.account}:${index?.indexedLedger}`,
  );

  useAccountWatch(campaign.account, index ? head.reload : book.reload);

  const serverFlows = useViews(FlowView, flowRefs).map(rowFlow);
  const serverRlusd = useViews(RlusdFlowView, rlusdRefs).map(rowRlusdFlow);

  const check =
    index && head.status === 'ready'
      ? checkIndex({
          complete: !loadOlder && !loadOlderRlusd,
          from: head.data.from,
          indexed: index.indexedLedger,
          ledger: head.data.flows,
          server: serverFlows,
        })
      : null;

  const ready: Pick<Book, 'balance' | 'flows' | 'read'> | null = index
    ? {
        balance: head.status === 'ready' ? head.data.balance : BigInt(index.balanceDrops),
        flows: [...(check?.ahead ?? []), ...serverFlows],
        read: !loadOlder && !loadOlderRlusd ? 'complete' : 'partial',
      }
    : book.status === 'ready'
      ? book.data
      : null;

  const read =
    index && ready ? { data: ready, reload: head.reload, status: 'ready' as const } : book;

  // Indexed boxes list the server's rows plus whatever the ledger's newest page has that the index has not reached yet.
  const rlusdFlows = index
    ? [
        ...(head.status === 'ready'
          ? head.data.rlusd.filter((flow) => !serverRlusd.some(({ hash }) => hash === flow.hash))
          : []),
        ...serverRlusd,
      ]
    : book.status === 'ready'
      ? book.data.rlusd
      : [];

  const loadMore =
    loadOlder || loadOlderRlusd
      ? () => {
          void loadOlder?.();
          void loadOlderRlusd?.();
        }
      : null;

  return { book, check, head, index, loadMore, read, ready, rlusdFlows };
};

export default function CampaignPage({ payees, siteHosts }: Props) {
  const { id } = useParams<{ id: string }>();
  const { auth } = useShared<SharedData>();
  const router = useRouter();

  const campaign = useCampaignRecord(id);

  const online = useOnline();
  const preset = useNetwork();
  const client = useClient();
  const wallet = useWallet();
  // `?tx=<hash>` (the link after a gift, or the try-it page) traces that one gift through the box.
  const [giftTx] = useQueryState('tx');
  const domain = useDomainCheck(campaign.account);
  const openedAt = msOf(campaign.createdAt) ?? 0;
  const { book, check, head, index, loadMore, read, ready, rlusdFlows } =
    useCampaignLedger(campaign);

  const ahead = check?.ahead ?? [];
  const flows = ready?.flows ?? [];
  const donations = giftsSince(flows, openedAt);
  const spent = flows.filter((flow) => flow.direction === 'out');
  // What a spending report can cite and name: payouts in XRP and in RLUSD, each in its own currency.
  const payouts = spendingPayouts(flows, rlusdFlows);

  const myGift = giftTx
    ? donations.find((flow) => flow.hash.toUpperCase() === giftTx.toUpperCase())
    : undefined;

  // RLUSD is never added to the XRP figures or the goal.
  const rlusdTotal = index ? BigInt(index.rlusdMicro) : receivedRlusd(rlusdFlows, openedAt);

  const { paidOut, pending, stats } = campaignFigures({
    ahead,
    complete: ready?.read === 'complete',
    donations,
    index,
    openedAt,
    spent,
  });

  const labels = new Map(payees.map((payee) => [payee.address, payee.label]));
  const isWalletOwner = wallet?.address === campaign.account;
  const isOrganizer = isWalletOwner && auth.user?.id === campaign.ownerId;
  const refresh = () => void router.refresh();

  const site = siteOf(campaign.url);

  // 満願: once the box reaches a thousand cranes, look for its own record on the ledger (and the gifts it names).
  const cranes = cranesOf(donations);
  const thousand = cranes.length >= KIGAN_COUNT;

  const kigan = useLedger(
    thousand
      ? () => readKigan(client, { account: campaign.account, campaign: campaign.id, openedAt })
      : null,
    `${campaign.account}:${thousand}`,
  );

  // Which voucher is this box's is read from its account on the ledger, never stored (src/xrpl/voucher.ts).
  const voucher = useLedger(
    wallet ? () => readCampaignVoucher(client, campaign.account, campaign.id) : null,
    `${campaign.account}:voucher:${Boolean(wallet)}`,
  );

  // Released is what the ledger says: the verifier's ECO_KAIHO credential to the box (src/campaign/release.ts).
  const trusted = useTrustedIssuers();
  const verifier = campaign.kind === 'SONAE' ? trusted.verifier : null;
  const release = useLedger(
    verifier
      ? () => readRelease(client, { box: campaign.account, campaignId: campaign.id, verifier })
      : null,
    `${campaign.account}:release:${verifier}`,
  );
  const released = release.status === 'ready' ? release.data : null;
  // A pledge box's progress is what it holds in escrow; its gift tally stays 0 until release (SonaePanel reads the same).
  const sonae = useSonaeHeld(
    campaign.account,
    campaign.kind === 'SONAE' ? campaign.condition : null,
  );
  // The database hears of a release first (the drill, the quake cron); the credential lands a ledger or two later. The
  // page asks again every 5 s for 2 minutes: a credential later than that waits for the back-fill
  // (src/campaign/release.ts), and the panel's "Try again" asks once more.
  const awaitingCredential =
    Boolean(campaign.releasedAt) && release.status === 'ready' && !released;

  useEffect(() => {
    if (!awaitingCredential) {
      return;
    }

    const timer = setInterval(release.reload, 5000);
    const stop = setTimeout(() => clearInterval(timer), 2 * 60_000);

    return () => {
      clearInterval(timer);
      clearTimeout(stop);
    };
  }, [awaitingCredential, release.reload]);

  const onChanged = () => {
    read.reload();
    release.reload();
  };

  const kiganRecord = kigan.status === 'ready' ? kigan.data.record : null;
  const kiganCranesToOffer =
    isWalletOwner &&
    kigan.status === 'ready' &&
    !kiganRecord &&
    kigan.data.cranes.length >= KIGAN_COUNT
      ? kigan.data.cranes
      : null;
  // Read once, as GoalProgress reads it: a tab left open across the deadline keeps its form until the page is read
  // again. A disaster fund keeps its own rules for the deadline (SonaePanel).
  const [now] = useState(Date.now);
  const ended = campaignEnded(campaign.kind, msOf(campaign.deadline), now);
  const hasGifts = stats.count > 0 || rlusdTotal > 0n;
  const showFigures = ready !== null && (online || stats.count > 0) && hasGifts;
  const givesThroughPage = !campaign.closedAt && !ended;
  const cranesMode = cranesTabMode({
    bookFailed: book.status === 'error',
    count: stats.count,
    givesThroughPage,
    hasIndex: index !== null,
    isRelief: campaign.kind === 'RELIEF',
    loading: ready === null,
    hasGifts,
    online,
  });

  return (
    <Section className="pt-4 pb-20 lg:py-12" gap={16}>
      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_26rem] lg:grid-rows-[auto_1fr] lg:items-start lg:gap-x-8 lg:gap-y-6">
        <CampaignHeader
          campaign={campaign}
          domainCheck={domain.check}
          kiganRecord={kiganRecord}
          received={
            campaign.kind === 'SONAE'
              ? sonae.escrows.status === 'ready'
                ? sonae.xrp
                : null
              : ready
                ? stats.total
                : null
          }
          released={released}
          siteHosts={siteHosts}
        />
        <DonateAside
          campaign={campaign}
          donations={donations}
          ended={ended}
          givesThroughPage={givesThroughPage}
          isOwner={auth.user?.id === campaign.ownerId}
          onChanged={onChanged}
          online={online}
          released={released}
        />
        {showFigures ? (
          <FiguresCard
            balance={ready.balance}
            complete={ready.read === 'complete'}
            flows={flows}
            openedAt={openedAt}
            paidOut={paidOut}
            pending={pending}
            rlusdTotal={rlusdTotal}
            stats={stats}
            received={stats.total}
          />
        ) : null}
      </div>
      {giftTx ? (
        <GiftTraceCard
          account={campaign.account}
          flows={flows}
          loading={ready === null}
          myGift={myGift}
        />
      ) : null}
      {/* Radio tabs: the long ledger sections stay one tap apart on a phone, without any script. */}
      <div className="tabs-border tabs">
        <SectionTab
          defaultChecked
          label={fbs('Thousand cranes', 'Campaign: thousand cranes heading')}
        >
          <CranesTab
            bookError={book.status === 'error' ? book.error : null}
            campaign={campaign}
            cranes={cranes}
            donations={donations}
            kiganCranes={kiganCranesToOffer}
            mode={cranesMode}
            mine={wallet?.address ?? null}
            onKiganRecorded={kigan.reload}
            onRetry={book.reload}
          />
        </SectionTab>

        <SectionTab label={fbs('Where the money went', 'Campaign: money trail heading')}>
          <MoneyTab
            campaign={campaign}
            flows={flows}
            isOrganizer={isOrganizer}
            labels={labels}
            onSaved={refresh}
            read={read}
            payouts={payouts}
          />
        </SectionTab>

        <SectionTab label={fbs('Every transaction', 'Campaign: ledger heading')}>
          <LedgerTab
            account={campaign.account}
            flows={flows}
            labels={labels}
            loadMore={loadMore}
            openedAt={openedAt}
            read={read}
            rlusd={rlusdFlows}
          />
        </SectionTab>
      </div>

      <BoxVouchers account={campaign.account} id={campaign.id} />

      <OwnerTools
        campaign={campaign}
        holder={wallet?.address ?? null}
        isWalletOwner={isWalletOwner}
        onDomainSet={domain.refresh}
        siteHosts={siteHosts}
        voucher={voucher}
      />

      {wallet && !isWalletOwner ? <BoxStaffPay account={campaign.account} /> : null}

      <AboutCard
        campaign={campaign}
        explorerHref={explorerAccount(preset, campaign.account)}
        indexNotice={
          index ? (
            <IndexNotice
              check={check}
              error={head.status === 'error' ? head.error : null}
              indexedLedger={index.indexedLedger}
              onRetry={head.reload}
            />
          ) : null
        }
        indexed={Boolean(index)}
        readingOlder={!index && ready?.read === 'partial'}
        site={site}
        truncated={ready?.read === 'truncated'}
      />

      {givesThroughPage ? <DonateBar relief={campaign.kind === 'RELIEF'} /> : null}
    </Section>
  );
}
