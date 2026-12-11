import { Link } from '@void/react';
import { useState } from 'react';
import { useLiveView, useView, view, ViewRef } from 'react-fate';
import { isNewCampaign } from '../campaign/campaignView.ts';
import { cardRelease } from '../campaign/cardRelease.ts';
import { daysLeft, goalPercent } from '../campaign/stats.ts';
import useSonaeHeld from '../campaign/ui/useSonaeHeld.ts';
import type { Campaign, CampaignLedger } from '../fate/server.ts';
import { photoUrl } from '../social/photo.ts';
import { formatXrp } from '../xrpl/network.ts';
import { formatMicro } from '../xrpl/rlusd.ts';
import { PrefectureName } from './PrefectureSelect.tsx';

// From the server's ledger index: no XRPL request per card.
export const CardTotalsView = view<CampaignLedger>()({
  gifts: true,
  id: true,
  indexedLedger: true,
  receivedDrops: true,
});

export const CampaignCardView = view<Campaign>()({
  account: true,
  condition: true,
  createdAt: true,
  deadline: true,
  description: true,
  goalDrops: true,
  id: true,
  kind: true,
  ledger: CardTotalsView,
  photo: true,
  prefecture: true,
  releasedAt: true,
  title: true,
});

export const KindBadge = ({ kind }: { kind: Campaign['kind'] }) =>
  kind === 'SONAE' ? (
    <span className="badge badge-sm whitespace-nowrap">
      <fbt desc="Campaign kind: disaster-triggered fund">Pledge box</fbt>
    </span>
  ) : (
    <span className="badge badge-sm whitespace-nowrap">
      <fbt desc="Campaign kind: relief donation box">Donation box</fbt>
    </span>
  );

const DeadlineBadge = ({ days }: { days: number | null }) => {
  if (days === null) {
    return null;
  }
  return days === 0 ? (
    <span className="badge badge-ghost badge-sm whitespace-nowrap">
      <fbt desc="Campaign: deadline passed">Ended</fbt>
    </span>
  ) : (
    <span className="badge badge-outline badge-sm whitespace-nowrap">
      <fbt desc="Campaign: days left until the deadline">
        <fbt:param name="days">{days}</fbt:param> days left
      </fbt>
    </span>
  );
};

const CampaignTotals = ({
  goalDrops,
  gifts,
  percent,
  received,
}: {
  goalDrops: number | null;
  gifts: number;
  percent: number | null;
  received: bigint;
}) => (
  <div className="mt-auto flex flex-col gap-1.5 pt-1">
    {percent === null ? null : (
      <progress aria-label={`${percent}%`} className="progress w-full" max={100} value={percent} />
    )}
    <p className="text-sm tabular-nums">
      <fbt desc="Campaign card: total received and number of gifts">
        <fbt:param name="xrp">
          <span className="font-display text-lg font-semibold">{formatXrp(received)}</span>
        </fbt:param>{' '}
        XRP from{' '}
        <fbt:plural count={gifts} many="gifts" showCount="yes">
          gift
        </fbt:plural>
      </fbt>
      {goalDrops ? (
        <span className="text-base-content/70"> / {formatXrp(BigInt(goalDrops))} XRP</span>
      ) : null}
    </p>
  </div>
);

// A pledge box takes no gifts until release: its card counts the pledges held in escrow, read from the ledger.
export const SonaeTotals = ({
  account,
  condition,
  goalDrops,
}: {
  account: string;
  condition: string | null;
  goalDrops: number | null;
}) => {
  const { escrows, held, micro, xrp } = useSonaeHeld(account, condition);

  if (escrows.status !== 'ready') {
    return null;
  }

  const percent = goalDrops ? goalPercent(xrp, goalDrops) : null;

  return (
    <div className="mt-auto flex flex-col gap-1.5 pt-1">
      {percent === null ? null : (
        <progress
          aria-label={`${percent}%`}
          className="progress w-full"
          max={100}
          value={percent}
        />
      )}
      <p className="text-sm tabular-nums">
        <fbt desc="Campaign card: XRP a pledge box holds in escrow and the number of pledges">
          <fbt:param name="xrp">
            <span className="font-display text-lg font-semibold">{formatXrp(xrp)}</span>
          </fbt:param>{' '}
          XRP held in escrow from{' '}
          <fbt:plural count={held.length} many="pledges" showCount="yes">
            pledge
          </fbt:plural>
        </fbt>
        {micro > 0n ? ` · ${formatMicro(micro)} RLUSD` : null}
        {goalDrops ? (
          <span className="text-base-content/70"> / {formatXrp(BigInt(goalDrops))} XRP</span>
        ) : null}
      </p>
    </div>
  );
};

export default function CampaignCard({
  campaign: ref,
  released,
}: {
  campaign: ViewRef<'Campaign'>;
  /** Accounts the ledger names as released (src/campaign/releasedBoxes.ts); null when it could not be read. */
  released: ReadonlyArray<string> | null;
}) {
  const campaign = useView(CampaignCardView, ref);
  const release = cardRelease({
    account: campaign.account,
    released,
    releasedInDb: Boolean(campaign.releasedAt),
  });
  const totals = useLiveView(CardTotalsView, campaign.ledger ?? undefined);
  const received = totals ? BigInt(totals.receivedDrops) : 0n;
  const percent = campaign.goalDrops ? goalPercent(received, campaign.goalDrops) : null;
  // Rendered on the server too: "new" and the day count may flip across a boundary, which is harmless text.
  const [now] = useState(Date.now);
  const isNew = isNewCampaign(campaign.createdAt, now);
  const days = campaign.deadline ? daysLeft(new Date(campaign.deadline).getTime(), now) : null;

  return (
    <Link
      className="group indicator block h-full w-full rounded-box focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      href={`/c/${campaign.id}`}
    >
      {isNew ? (
        <span className="indicator-item mr-6 badge badge-sm badge-secondary">
          <fbt desc="Campaign card: opened in the last week badge">New</fbt>
        </span>
      ) : null}
      <div className="card h-full w-full min-w-0 overflow-hidden border-base-300 bg-base-100 shadow-sm transition duration-200 card-border hover:-translate-y-0.5 hover:shadow-md motion-reduce:transition-none motion-reduce:hover:translate-y-0">
        {/* No photo, no cover: an empty placeholder doubled each card's height and buried the titles on phones. */}
        {campaign.photo ? (
          <figure className="aspect-[16/9] bg-base-200">
            <img
              alt=""
              className="size-full object-cover transition duration-300 group-hover:scale-[1.03] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
              loading="lazy"
              src={photoUrl(campaign.photo)}
            />
          </figure>
        ) : null}
        <div className="card-body min-w-0 gap-2 sm:gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <KindBadge kind={campaign.kind} />
            {campaign.prefecture ? (
              <span className="badge badge-sm whitespace-nowrap">
                <PrefectureName name={campaign.prefecture} />
              </span>
            ) : null}
            {release === 'released' ? (
              <span className="badge badge-soft badge-sm whitespace-nowrap badge-success">
                <fbt desc="Campaign: released badge">Released</fbt>
              </span>
            ) : release === 'unconfirmed' ? (
              <span className="badge badge-ghost badge-sm whitespace-nowrap">
                <fbt desc="Campaign card: the database says this pledge box was released, but the ledger could not be read to confirm it">
                  Release not confirmed on the ledger
                </fbt>
              </span>
            ) : null}
            <DeadlineBadge days={days} />
          </div>
          <h3 className="card-title text-lg break-words">{campaign.title}</h3>
          <p className="line-clamp-2 text-sm break-words text-base-content/70 sm:line-clamp-3">
            {campaign.description}
          </p>
          {campaign.kind === 'SONAE' ? (
            <SonaeTotals
              account={campaign.account}
              condition={campaign.condition}
              goalDrops={campaign.goalDrops}
            />
          ) : totals?.indexedLedger ? (
            <CampaignTotals
              goalDrops={campaign.goalDrops}
              gifts={totals.gifts}
              percent={percent}
              received={received}
            />
          ) : null}
        </div>
      </div>
    </Link>
  );
}
