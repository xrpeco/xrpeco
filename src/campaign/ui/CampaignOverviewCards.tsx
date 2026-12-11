import { ExternalLink, MapPin } from 'lucide-react';
import { type ComponentProps, type ReactNode, Suspense, useEffect, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import { type Deferred, useLiveListView, useViews, type ViewRef } from 'react-fate';
import type { IndexCheck } from '../../index/flows.ts';
import { photoUrl } from '../../social/photo.ts';
import Card from '../../ui/Card.tsx';
import ErrorView from '../../ui/Error.tsx';
import { LedgerError, LedgerLoading } from '../../ui/LedgerState.tsx';
import { ACCOUNT_TX_MAX } from '../../xrpl/ledger.ts';
import { msOf, siteOf } from '../campaignView.ts';
import { type CampaignRecord, UpdateConnectionView, UpdateView } from '../campaignViews.ts';
import type { SpendingPayout } from '../payout.ts';
import { reportSignature } from '../proofName.ts';
import { DonateCard } from './CampaignDetailCards.tsx';
import MatchPanel from './MatchPanel.tsx';
import OfflineLedgerNote from './OfflineLedgerNote.tsx';
import { SpendingTimeline } from './SpendingTimeline.tsx';
// Both are heavy and only useful once the ledger has answered.

export const DonateBar = ({ relief }: { relief: boolean }) => {
  const [formInView, setFormInView] = useState(true);

  useEffect(() => {
    const form = document.getElementById('donate');

    if (!form) {
      return;
    }

    const observer = new IntersectionObserver((entries) =>
      setFormInView(entries.some((entry) => entry.isIntersecting)),
    );

    observer.observe(form);

    return () => observer.disconnect();
  }, []);

  return formInView ? null : (
    <div className="fixed inset-x-0 bottom-[calc(4rem+env(safe-area-inset-bottom))] z-10 border-t border-base-300 bg-base-100/95 py-2 ps-4 pe-20 backdrop-blur lg:hidden">
      <a className="btn w-full btn-primary" href="#donate">
        {relief ? (
          <fbt desc="Campaign: sticky phone bar button back to the donate form">Donate</fbt>
        ) : (
          <fbt desc="Campaign: sticky phone bar button back to the disaster fund form">
            Pledge to the fund
          </fbt>
        )}
      </a>
    </div>
  );
};

export const DonateAside = ({
  campaign,
  donations,
  ended,
  givesThroughPage,
  isOwner,
  onChanged,
  online,
  released,
}: {
  campaign: CampaignRecord;
  donations: ComponentProps<typeof DonateCard>['donations'];
  ended: boolean;
  givesThroughPage: boolean;
  isOwner: boolean;
  onChanged: ComponentProps<typeof DonateCard>['onChanged'];
  online: boolean;
  released: ComponentProps<typeof DonateCard>['released'];
}) => (
  <div className="flex min-w-0 flex-col gap-4 lg:col-start-2 lg:row-span-2 lg:row-start-1">
    {online ? null : <OfflineLedgerNote />}
    <div className="scroll-mt-20" id="donate">
      {/* A disabled fieldset turns off every button and field inside it, so nothing is signed against an unread ledger. */}
      <fieldset className="contents" disabled={!online}>
        <DonateCard
          campaign={campaign}
          donations={donations}
          ended={ended}
          isOwner={isOwner}
          onChanged={onChanged}
          released={released}
        />
      </fieldset>
    </div>
    {/* Past the deadline nothing new is given through the page, and a unit locked until the deadline cannot be released. */}
    {campaign.kind === 'RELIEF' && givesThroughPage ? (
      <fieldset className="contents" disabled={!online}>
        <MatchPanel campaign={campaign} deadlineMs={msOf(campaign.deadline)} gifts={donations} />
      </fieldset>
    ) : null}
  </div>
);

// One radio tab: the radio and its panel are siblings, so switching tabs needs no script.
export const SectionTab = ({
  children,
  defaultChecked,
  label,
}: {
  children: ReactNode;
  defaultChecked?: boolean;
  label: string;
}) => (
  <>
    <input
      aria-label={label}
      className="tab"
      defaultChecked={defaultChecked}
      name="campaign-sections"
      type="radio"
    />
    <div className="tab-content space-y-6 pt-4">{children}</div>
  </>
);

// What the browser found when it compared the server's index with the ledger's newest page.
export const IndexNotice = ({
  check,
  error,
  indexedLedger,
  onRetry,
}: {
  check: IndexCheck | null;
  error: string | null;
  indexedLedger: number;
  onRetry: () => void;
}) => {
  if (error !== null) {
    return <LedgerError error={error} onRetry={onRetry} />;
  }

  if (check === null) {
    return (
      <p aria-live="polite" className="flex items-center gap-2 text-xs text-base-content/70">
        <span aria-hidden className="loading loading-xs loading-spinner" />
        <fbt desc="Campaign: index check running">Checking these figures against the ledger…</fbt>
      </p>
    );
  }

  const differences = check.missing.length + check.unknown.length;

  return (
    <div aria-live="polite" className="flex flex-col gap-2">
      {differences > 0 ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Campaign: index differs from the ledger">
            Our index differs from the ledger on <fbt:param name="count">{differences}</fbt:param>{' '}
            transactions. The ledger is the source of truth: check the explorer.
          </fbt>
        </div>
      ) : check.checked === 0 ? (
        <p className="text-xs text-base-content/70">
          <fbt desc="Campaign: the browser had no indexed transactions to compare with the ledger">
            No indexed transactions to compare yet. Indexed up to ledger{' '}
            <fbt:param name="ledger">{indexedLedger}</fbt:param>.
          </fbt>
        </p>
      ) : (
        <p className="flex flex-wrap items-center gap-2 text-xs">
          <span className="badge badge-sm badge-success">
            <fbt desc="Campaign: index matches the ledger badge">Matches the ledger</fbt>
          </span>
          <span className="text-base-content/70">
            <fbt desc="Campaign: how much of the index the browser checked">
              <fbt:param name="checked">{check.checked}</fbt:param> recent transactions checked in
              your browser; indexed up to ledger{' '}
              <fbt:param name="ledger">{indexedLedger}</fbt:param>.
            </fbt>
          </span>
        </p>
      )}
      {check.ahead.length > 0 ? (
        <p className="text-xs text-base-content/70">
          <fbt desc="Campaign: ledger has transactions the index has not read yet">
            The ledger is ahead of our index by{' '}
            <fbt:param name="count">{check.ahead.length}</fbt:param> transactions; they are included
            above.
          </fbt>
        </p>
      ) : null}
    </div>
  );
};

// Offline the reports may not be saved yet; that must not replace the whole page with an error.
export const ReportsGuard = ({ children }: { children: ReactNode }) => (
  <ErrorBoundary fallbackRender={({ error }) => <ErrorView error={error} />}>
    <Suspense fallback={<LedgerLoading rows={3} />}>{children}</Suspense>
  </ErrorBoundary>
);

// Spending reports stay deferred behind their own Suspense boundary and update live via fate SSE.
export const CampaignUpdates = ({
  box,
  campaignId,
  labels,
  organizer,
  payouts,
  thanks,
  updates: ref,
}: {
  box: string;
  campaignId: string;
  labels: ReadonlyMap<string, string>;
  // The organizer's forms; the report form offers first the payouts no report cites yet.
  organizer: ((cited: ReadonlySet<string>) => ReactNode) | null;
  payouts: ReadonlyArray<SpendingPayout>;
  // Shown once the box has reported its spending: the thank-you crane for donors (and the owner's side).
  thanks: ReactNode;
  updates: Deferred<{ items: ReadonlyArray<{ node: ViewRef<'CampaignUpdate'> }> }>;
}) => {
  const [edges = [], loadOlder] = useLiveListView(UpdateConnectionView, ref);

  const rows = useViews(
    UpdateView,
    edges.map(({ node }) => node),
  );

  const updates = rows.map((row) => ({
    body: row.body,
    cid: row.cid,
    createdAt: msOf(row.createdAt) ?? 0,
    id: row.id,
    photo: row.photo,
    signature: reportSignature(
      { body: row.body, campaignId, photo: row.photo, proof: row.proof, txHashes: row.txHashes },
      box,
    ),
    txHashes: row.txHashes,
  }));

  return (
    <>
      <SpendingTimeline labels={labels} payouts={payouts} updates={updates} />
      {labels.size > 0 ? (
        <p className="text-xs text-base-content/70">
          <fbt desc="Campaign: payee names are organizer labels outside the signed report">
            Payee names are labels the organizer set. They are not part of the signed report and can
            change later; the address is what the ledger records.
          </fbt>
        </p>
      ) : null}
      {loadOlder ? (
        <button className="btn w-fit btn-outline btn-sm" onClick={loadOlder} type="button">
          <fbt desc="Campaign: load older spending reports">Show older reports</fbt>
        </button>
      ) : null}
      {updates.length > 0 ? thanks : null}
      {organizer?.(new Set(updates.flatMap((update) => update.txHashes)))}
    </>
  );
};

export const AboutCard = ({
  campaign,
  explorerHref,
  indexNotice,
  indexed,
  readingOlder,
  site,
  truncated,
}: {
  campaign: CampaignRecord;
  explorerHref: string;
  indexNotice: ReactNode;
  indexed: boolean;
  readingOlder: boolean;
  site: ReturnType<typeof siteOf>;
  truncated: boolean;
}) => (
  <div className="scroll-mt-20" id="about">
    <Card title={<fbt desc="Campaign: about this box heading">About this box</fbt>}>
      {campaign.photo ? (
        <img
          alt=""
          className="aspect-video w-full max-w-3xl rounded-box object-cover"
          loading="lazy"
          src={photoUrl(campaign.photo)}
        />
      ) : null}
      <p className="max-w-3xl whitespace-pre-line text-base-content/75">{campaign.description}</p>
      {campaign.beneficiary ? (
        <div className="max-w-3xl">
          <h3 className="text-sm font-medium">
            <fbt desc="Campaign: purpose heading">Who it helps</fbt>
          </h3>
          <p className="whitespace-pre-line text-base-content/75">{campaign.beneficiary}</p>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {campaign.place || campaign.lat != null ? (
          <span className="flex items-center gap-1">
            <MapPin aria-hidden className="size-4" />
            {campaign.lat != null && campaign.lng != null ? (
              <a
                className="link"
                href={`https://www.openstreetmap.org/?mlat=${campaign.lat}&mlon=${campaign.lng}#map=15/${campaign.lat}/${campaign.lng}`}
                rel="noreferrer"
                target="_blank"
              >
                {campaign.place || `${campaign.lat}, ${campaign.lng}`}
              </a>
            ) : (
              campaign.place
            )}
          </span>
        ) : null}
        {site?.protocol === 'https:' ? (
          <a
            className="flex link items-center gap-1 break-all"
            href={site.href}
            rel="noreferrer nofollow"
            target="_blank"
          >
            <ExternalLink aria-hidden className="size-4 shrink-0" />
            {site.host}
          </a>
        ) : null}
      </div>
      <a
        className="w-fit link font-mono text-sm break-all"
        href={explorerHref}
        rel="noreferrer"
        target="_blank"
      >
        {campaign.account}
      </a>
      {indexNotice}
      {readingOlder ? (
        <p aria-live="polite" className="flex items-center gap-2 text-xs text-base-content/70">
          <span aria-hidden className="loading loading-xs loading-spinner" />
          <fbt desc="Campaign: older history still loading">Reading older transactions…</fbt>
        </p>
      ) : null}
      {truncated ? (
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Campaign: history truncated notice">
            History truncated at <fbt:param name="count">{ACCOUNT_TX_MAX}</fbt:param> transactions.
            Totals cover only the newest ones; the explorer has the full history.
          </fbt>
        </div>
      ) : null}
      <p className="text-xs text-base-content/70">
        {indexed ? (
          <fbt desc="Campaign: glass box explanation with the server index">
            These figures come from our index of the public ledger, and your browser checks the
            newest transactions against the ledger itself. Anyone can check every one in the
            explorer.
          </fbt>
        ) : (
          <fbt desc="Campaign: glass box explanation">
            Every figure on this page is read from the public ledger in your browser, not from our
            server. Anyone can check it in the explorer.
          </fbt>
        )}
      </p>
    </Card>
  </div>
);
