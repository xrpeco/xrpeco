import { Link } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { BadgeCheck, ExternalLink, Search, ShieldCheck, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import type { RpcClient } from 'xrp-dev/client';
import { goalPercent } from '../src/campaign/stats.ts';
import { categoryLabel } from '../src/directory/categoryLabel.ts';
import { CURATED } from '../src/directory/curated.ts';
import {
  arrangeCampaigns,
  LEDGER_CONCURRENCY,
  readVerifiedShops,
  summarizeBoxes,
  type CampaignFilter,
  type CampaignStats,
  type DirectoryCampaign,
} from '../src/directory/directory.ts';
import cx from '../src/lib/cx.tsx';
import { mapLimit } from '../src/lib/mapLimit.ts';
import { asPrefecture } from '../src/lib/prefectures.ts';
import { KindBadge } from '../src/ui/CampaignCard.tsx';
import Card from '../src/ui/Card.tsx';
import { NO_ZOOM } from '../src/ui/Input.tsx';
import LedgerState, { LedgerError } from '../src/ui/LedgerState.tsx';
import PrefectureSelect, { PrefectureName } from '../src/ui/PrefectureSelect.tsx';
import Section from '../src/ui/Section.tsx';
import { didPage, readDid, vouchesFor } from '../src/xrpl/did.ts';
import { explorerAccount, formatXrp, useClient, useNetwork } from '../src/xrpl/network.ts';
import useLedger from '../src/xrpl/useLedger.ts';
import type { Props } from './directory.server.ts';

type BoxStats = CampaignStats & { balance: bigint };

// Totals come from the server's ledger index; only the DID check (one request per box) is read here.
const readVouched = async (
  client: RpcClient,
  campaigns: ReadonlyArray<DirectoryCampaign>,
  siteHosts: ReadonlyArray<string>,
) => {
  const host = window.location.host;

  const vouched = await mapLimit(campaigns, LEDGER_CONCURRENCY, async (campaign) =>
    vouchesFor(
      didPage(await readDid(client, campaign.account).catch(() => null)),
      host,
      `/c/${campaign.id}`,
      siteHosts,
    )
      ? [campaign.id]
      : [],
  );

  return new Set(vouched.flat());
};

const statsOf = (campaigns: Props['campaigns']) =>
  new Map(
    campaigns.flatMap((row): Array<[string, BoxStats]> =>
      !row.indexedLedger
        ? []
        : [
            [
              row.id,
              {
                balance: BigInt(row.balanceDrops ?? 0),
                count: row.gifts ?? 0,
                received: BigInt(row.receivedDrops ?? 0),
              },
            ],
          ],
    ),
  );

const formatDate = (ms: number, locale: string) =>
  new Date(ms).toLocaleDateString(locale, { timeZone: 'Asia/Tokyo' });

const BoxRow = ({
  campaign,
  stats,
  vouched,
}: {
  campaign: DirectoryCampaign;
  stats?: BoxStats;
  vouched: boolean;
}) => {
  const { locale } = useLocaleContext();
  // No goal, or totals not indexed yet: nothing honest to draw.
  const percent =
    campaign.goalDrops && stats ? goalPercent(stats.received, campaign.goalDrops) : null;

  const goalText =
    percent === null || !campaign.goalDrops
      ? ''
      : fbs(
          [
            fbs.param('percent', percent),
            '% of the ',
            fbs.param('goal', formatXrp(BigInt(campaign.goalDrops))),
            ' XRP goal',
          ],
          'Directory: share of the box goal received; params are a whole percent and the goal in XRP',
        );

  return (
    <li className="list-row">
      <div className="list-col-grow flex min-w-0 flex-col gap-1">
        <div className="flex flex-wrap items-center gap-2">
          <KindBadge kind={campaign.kind} />
          {campaign.prefecture ? (
            <span className="badge badge-sm whitespace-nowrap">
              <PrefectureName name={campaign.prefecture} />
            </span>
          ) : null}
          {vouched ? (
            <span
              className="badge gap-1 badge-soft badge-sm whitespace-nowrap badge-success"
              title={fbs(
                'The box’s account publishes a DID on the ledger that links back to this page.',
                'Directory: DID badge hint',
              )}
            >
              <BadgeCheck aria-hidden className="size-3.5" />
              <fbt desc="Directory: DID verified badge">DID</fbt>
            </span>
          ) : null}
        </div>
        <Link className="link font-semibold link-hover" href={`/c/${campaign.id}`}>
          {campaign.title}
        </Link>
        <span className="flex flex-wrap items-center gap-3 text-xs text-base-content/70">
          <fbt desc="Directory: campaign opened date">
            Opened <fbt:param name="date">{formatDate(campaign.createdAt, locale)}</fbt:param>
          </fbt>
          {campaign.kind === 'RELIEF' ? (
            <Link
              className="inline-flex min-h-11 link items-center"
              href={`/give?to=${campaign.id}`}
            >
              <fbt desc="Directory: add a box to the donation basket">Add to basket</fbt>
            </Link>
          ) : null}
        </span>
        {percent === null ? null : (
          <>
            <span className="tooltip tooltip-top mt-1 w-full max-w-xs" data-tip={goalText}>
              <progress
                aria-label={fbs('Progress toward the goal', 'Campaign: goal progress bar label')}
                className="progress w-full focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-base-content"
                max={100}
                tabIndex={0}
                value={percent}
              />
            </span>
            <span className="text-xs tabular-nums">{goalText}</span>
          </>
        )}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm tabular-nums max-sm:row-start-2 sm:flex-col sm:items-end sm:text-right">
        {stats ? (
          <>
            <span>
              <fbt desc="Directory: total received">
                Received <fbt:param name="xrp">{formatXrp(stats.received)}</fbt:param> XRP
              </fbt>
            </span>
            <span>
              <fbt desc="Directory: number of donations">
                <fbt:param name="count">{stats.count}</fbt:param> donations
              </fbt>
            </span>
            <span className="text-base-content/70">
              <fbt desc="Directory: current balance">
                Balance <fbt:param name="xrp">{formatXrp(stats.balance)}</fbt:param> XRP
              </fbt>
            </span>
          </>
        ) : (
          <span className="text-base-content/70">
            <fbt desc="Directory: box not yet indexed">Totals appear within a minute</fbt>
          </span>
        )}
      </div>
    </li>
  );
};

const BoxSummary = ({ summary }: { summary: ReturnType<typeof summarizeBoxes> }) => (
  <div className="stats w-full stats-vertical border border-base-300 bg-base-100 shadow-sm sm:stats-horizontal [&_.stat]:min-w-0 [&_.stat-desc]:whitespace-normal [&_.stat-title]:whitespace-normal [&_.stat-value]:text-2xl [&_.stat-value]:break-words [&_.stat-value]:whitespace-normal">
    <div className="stat">
      <div className="stat-title">
        <fbt desc="Directory summary: number of donation boxes listed">Donation boxes</fbt>
      </div>
      <div className="stat-value tabular-nums">{summary.boxes.toLocaleString()}</div>
    </div>
    <div className="stat">
      <div className="stat-title">
        <fbt desc="Directory summary: number of gifts the listed boxes received">Gifts</fbt>
      </div>
      <div className="stat-value tabular-nums">{summary.gifts.toLocaleString()}</div>
    </div>
    <div className="stat">
      <div className="stat-title">
        <fbt desc="Directory summary: total XRP the listed boxes received">Total received</fbt>
      </div>
      <div className="stat-value tabular-nums">
        {formatXrp(summary.received)} <span className="text-base font-normal">XRP</span>
      </div>
      <div className="stat-desc">
        <fbt desc="Directory summary: the total counts XRP only and boxes whose totals are indexed">
          XRP only; boxes whose totals are not indexed yet add nothing.
        </fbt>
      </div>
    </div>
  </div>
);

const DonationBoxes = ({ campaigns, siteHosts }: Pick<Props, 'campaigns' | 'siteHosts'>) => {
  const client = useClient();

  const [filter, setFilter] = useState<CampaignFilter>({
    kind: 'ALL',
    prefecture: '',
    query: '',
    sort: 'newest',
  });

  const did = useLedger(
    () => readVouched(client, campaigns, siteHosts),
    campaigns.map(({ id }) => id).join(),
  );

  const statsById = statsOf(campaigns);
  const shown = arrangeCampaigns(campaigns, statsById, filter);

  return (
    <Card title={<fbt desc="Directory: donation boxes heading">Donation boxes</fbt>}>
      <p className="text-sm text-base-content/70">
        <fbt desc="Directory: donation boxes explanation">
          Every box here receives XRP on the public ledger. The totals below come from our index of
          that ledger, updated every minute; each box&apos;s page checks them against the ledger.
        </fbt>
      </p>
      <BoxSummary summary={summarizeBoxes(shown, statsById)} />
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-4 lg:grid-cols-4">
        <label className={cx('input col-span-2 w-full sm:col-span-3 lg:col-span-1', NO_ZOOM)}>
          <Search aria-hidden className="size-4 opacity-60" />
          <input
            aria-label={fbs('Search donation boxes', 'Directory: search label')}
            onChange={(event) => setFilter({ ...filter, query: event.target.value })}
            placeholder={fbs('Title, address, prefecture', 'Directory: search placeholder')}
            type="search"
            value={filter.query}
          />
        </label>
        <select
          aria-label={fbs('Kind', 'Directory: kind filter label')}
          className={cx('select w-full', NO_ZOOM)}
          onChange={(event) =>
            setFilter({
              ...filter,
              kind:
                event.target.value === 'RELIEF' || event.target.value === 'SONAE'
                  ? event.target.value
                  : 'ALL',
            })
          }
          value={filter.kind}
        >
          <option value="ALL">{fbs('All kinds', 'Directory: kind filter option')}</option>
          <option value="RELIEF">{fbs('Donation box', 'Directory: kind filter option')}</option>
          <option value="SONAE">{fbs('Pledge box', 'Directory: kind filter option')}</option>
        </select>
        <PrefectureSelect
          className="select w-full"
          empty={fbs('All prefectures', 'Directory: prefecture filter option')}
          label={fbs('Prefecture', 'Directory: prefecture filter label')}
          onChange={(prefecture) => setFilter({ ...filter, prefecture })}
          value={asPrefecture(filter.prefecture)}
        />
        <select
          aria-label={fbs('Sort', 'Directory: sort label')}
          className={cx('select col-span-2 w-full sm:col-span-1', NO_ZOOM)}
          onChange={(event) =>
            setFilter({
              ...filter,
              sort: event.target.value === 'received' ? 'received' : 'newest',
            })
          }
          value={filter.sort}
        >
          <option value="newest">{fbs('Newest', 'Directory: sort option')}</option>
          <option value="received">{fbs('Most received', 'Directory: sort option')}</option>
        </select>
      </div>
      {did.status === 'error' ? <LedgerError error={did.error} onRetry={did.reload} /> : null}
      {shown.length === 0 ? (
        <p className="text-sm text-base-content/70">
          {campaigns.length === 0 ? (
            <fbt desc="Directory: no campaigns at all">No donation boxes yet.</fbt>
          ) : (
            <fbt desc="Directory: no campaigns match filter">No donation boxes match.</fbt>
          )}
        </p>
      ) : (
        <ul className="list -mx-4">
          {shown.map((campaign) => (
            <BoxRow
              campaign={campaign}
              key={campaign.id}
              stats={statsById.get(campaign.id)}
              vouched={did.status === 'ready' && did.data.has(campaign.id)}
            />
          ))}
        </ul>
      )}
    </Card>
  );
};

const VerifiedShops = ({ campaigns }: { campaigns: ReadonlyArray<DirectoryCampaign> }) => {
  const client = useClient();
  const network = useNetwork();

  const shops = useLedger(
    () => readVerifiedShops(client, campaigns),
    campaigns.map(({ id }) => id).join(),
  );

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <ShieldCheck aria-hidden className="size-5" />
          <fbt desc="Directory: verified shops heading">Verified shops (on the ledger)</fbt>
        </span>
      }
    >
      <p className="text-sm text-base-content/70">
        <fbt desc="Directory: verified shops explanation">
          A donation box issued these shops a shop credential and the shop accepted it; both
          signatures are on the XRP Ledger.
        </fbt>
      </p>
      <LedgerState read={shops}>
        {(list) =>
          list.length === 0 ? (
            <p className="text-sm text-base-content/70">
              <fbt desc="Directory: no verified shops">No verified shops yet.</fbt>
            </p>
          ) : (
            <ul className="list -mx-4">
              {list.map((shop) => (
                <li className="list-row" key={`${shop.issuer}:${shop.subject}`}>
                  <div className="list-col-grow flex min-w-0 flex-col gap-1">
                    <a
                      className="link font-mono text-xs break-all link-hover sm:text-sm"
                      href={explorerAccount(network, shop.subject)}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {shop.subject}
                    </a>
                    <span className="text-xs text-base-content/70">
                      <fbt desc="Directory: shop vouched by campaign">
                        Vouched by{' '}
                        <fbt:param name="campaign">
                          <Link className="link" href={`/c/${shop.campaignId}`}>
                            {shop.issuerTitle}
                          </Link>
                        </fbt:param>
                      </fbt>
                    </span>
                  </div>
                </li>
              ))}
            </ul>
          )
        }
      </LedgerState>
    </Card>
  );
};

const Unverified = () => (
  <details className="collapse-arrow collapse min-w-0 border border-base-300 bg-base-100 shadow-sm">
    <summary className="collapse-title ps-6">
      <h2 className="flex items-center gap-2 text-xl font-semibold">
        <TriangleAlert aria-hidden className="size-5 shrink-0 text-warning" />
        <fbt desc="Directory: unverified heading">
          Unverified: other organisations and services that accept XRP
        </fbt>
      </h2>
    </summary>
    <div className="collapse-content flex flex-col gap-4 px-6">
      <div className="alert alert-soft alert-warning" role="note">
        <span className="text-sm">
          <fbt desc="Directory: unverified disclaimer">
            Not verified. Collected by hand from each organisation&apos;s own page on the date
            shown, and may be out of date. xrpeco does not endorse them. Check the source before you
            send anything.
          </fbt>
        </span>
      </div>
      <ul className="list -mx-4">
        {CURATED.filter(({ xrp }) => !xrp).map((entry) => (
          <li className="list-row" key={entry.source}>
            <div className="list-col-grow flex min-w-0 flex-col gap-1">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{entry.name}</span>
                <span className="badge badge-soft badge-sm">{categoryLabel(entry.category)}</span>
                <span className="badge badge-sm">{entry.country}</span>
              </div>
              <p className="text-sm text-base-content/70">{entry.description}</p>
              {entry.via ? <p className="text-xs text-base-content/70">{entry.via}</p> : null}
              <a
                className="flex min-h-11 w-fit link items-center gap-1 text-xs break-all link-hover"
                href={entry.source}
                rel="noreferrer"
                target="_blank"
              >
                <ExternalLink aria-hidden className="size-3 shrink-0" />
                <fbt desc="Directory: curated source link">
                  Source (checked <fbt:param name="date">{entry.checkedAt}</fbt:param>)
                </fbt>
              </a>
            </div>
          </li>
        ))}
      </ul>
    </div>
  </details>
);

export default function DirectoryPage({ campaigns, siteHosts }: Props) {
  return (
    <Section title={<fbt desc="Directory: page heading">Where to donate and spend XRP</fbt>}>
      <DonationBoxes campaigns={campaigns} siteHosts={siteHosts} />
      <VerifiedShops campaigns={campaigns} />
      <Unverified />
    </Section>
  );
}
