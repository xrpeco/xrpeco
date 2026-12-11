import { Link } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import {
  ExternalLink,
  MapPin,
  MessagesSquare,
  Radio,
  ShieldCheck,
  Siren,
  Star,
} from 'lucide-react';
import type { ComponentProps } from 'react';
import { readVerifiedShops } from '../../src/directory/directory.ts';
import { intensityLabel } from '../../src/disaster/disaster.ts';
import { loadReport } from '../../src/disaster/disasterFeed.ts';
import cx from '../../src/lib/cx.tsx';
import { savePrefecture, useSavedPrefecture } from '../../src/lib/usePrefecture.ts';
import { kindLabels } from '../../src/social/PostCard.tsx';
import { buttonClasses } from '../../src/ui/Button.tsx';
import { KindBadge } from '../../src/ui/CampaignCard.tsx';
import Card from '../../src/ui/Card.tsx';
import LedgerState from '../../src/ui/LedgerState.tsx';
import { PrefectureName } from '../../src/ui/PrefectureSelect.tsx';
import Section from '../../src/ui/Section.tsx';
import { explorerAccount, formatXrp, useClient, useNetwork } from '../../src/xrpl/network.ts';
import useLedger from '../../src/xrpl/useLedger.ts';
import type { Props } from './[pref].server.ts';

const QUAKES_SHOWN = 3;

const More = ({
  children,
  href,
}: {
  children: string;
  href: ComponentProps<typeof Link>['href'];
}) => (
  <Link className="inline-flex min-h-11 link items-center text-sm link-primary" href={href}>
    {children}
  </Link>
);

const Muted = ({ children }: { children: string }) => (
  <p className="text-sm text-base-content/70">{children}</p>
);

// The same report /disaster shows, from the shared client cache (src/disaster/disasterFeed.ts).
const Disaster = ({ alerts, prefecture }: Pick<Props, 'alerts' | 'prefecture'>) => {
  const report = useLedger(() => loadReport(prefecture), prefecture);
  const { locale } = useLocaleContext();
  const pref = encodeURIComponent(prefecture);
  const quakeAlerts = alerts.filter((alert) => alert.kind === 'quake').slice(0, QUAKES_SHOWN);
  // A bulletin reissued under the same title (a tornado watch every few minutes) is one line: its newest issue,
  // since `alerts` comes newest first. Every issue stays on /news.
  const latestAlerts = alerts.filter(
    (alert, index) => alerts.findIndex((other) => other.title === alert.title) === index,
  );

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <Siren aria-hidden className="size-5" />
          <fbt desc="Area: quakes and warnings heading">Quakes and warnings</fbt>
        </span>
      }
    >
      {report.status === 'ready' ? (
        <>
          <ul className="flex flex-wrap gap-2">
            {(report.data.jma?.data.warnings ?? []).map((warning) => (
              <li
                className={cx(
                  'badge',
                  warning.level >= 40
                    ? 'badge-error'
                    : warning.level >= 30
                      ? 'badge-warning'
                      : 'badge-soft badge-warning',
                )}
                key={warning.name}
              >
                {warning.name}
              </li>
            ))}
          </ul>
          {(() => {
            const felt = (report.data.p2p?.data.quakes ?? [])
              .filter((quake) => quake.prefectures.includes(prefecture))
              .slice(0, QUAKES_SHOWN);

            return felt.length === 0 ? (
              <Muted>
                {fbs('No recent quakes felt here.', 'Area: no recent quakes in the prefecture')}
              </Muted>
            ) : (
              <ul className="list -mx-4">
                {/* The feed can carry two reports of one quake, with the same time. */}
                {felt.map((quake, index) => (
                  // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- read-only feed without stable item ids; index disambiguates identical timestamps
                  <li className="list-row items-center" key={`${quake.time}-${index}`}>
                    <span
                      className={cx(
                        'badge whitespace-nowrap',
                        quake.maxScale >= 55
                          ? 'badge-error'
                          : quake.maxScale >= 45
                            ? 'badge-warning'
                            : 'badge-soft',
                      )}
                    >
                      <fbt desc="Area: maximum seismic intensity of a quake">
                        Intensity{' '}
                        <fbt:param name="scale">{intensityLabel(quake.maxScale)}</fbt:param>
                      </fbt>
                    </span>
                    <span className="text-sm">
                      {quake.time.slice(5, 16)} {quake.hypocenter ?? ''}
                    </span>
                  </li>
                ))}
              </ul>
            );
          })()}
        </>
      ) : report.status === 'error' ? (
        <Muted>
          {fbs(
            'Quake and warning feeds could not be read.',
            'Area: disaster report failed to load',
          )}
        </Muted>
      ) : (
        // Sized like the loaded rows (pt-4 stands for the empty warnings list's gap) so the cards below do
        // not jump; quake alerts stored for the area predict felt quakes in the feed, or the one-line empty state.
        <div aria-hidden className="flex flex-col gap-1 pt-4">
          {quakeAlerts.length === 0 ? (
            <div className="h-5 w-full skeleton" />
          ) : (
            quakeAlerts.map((alert) => (
              <div className="h-16 w-full skeleton sm:h-14" key={alert.id} />
            ))
          )}
        </div>
      )}
      {latestAlerts.length > 0 ? (
        <ul className="flex flex-col gap-1">
          {latestAlerts.map((alert) => (
            <li className="flex flex-wrap items-baseline gap-x-2" key={alert.id}>
              <time
                className="font-mono text-xs text-base-content/70"
                dateTime={new Date(alert.publishedAt).toISOString()}
              >
                {new Date(alert.publishedAt).toLocaleString(locale, {
                  dateStyle: 'medium',
                  timeStyle: 'short',
                  timeZone: 'Asia/Tokyo',
                })}
              </time>
              <a
                className="inline-flex link items-center gap-1 text-sm link-hover"
                href={alert.url}
                rel="noreferrer"
                target="_blank"
              >
                <Radio aria-hidden className="size-3" />
                {alert.title}
                <ExternalLink aria-hidden className="size-3" />
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap gap-4">
        <More href={`/disaster?pref=${pref}`}>
          {fbs('Disaster information', 'Area: link to the disaster page for this prefecture')}
        </More>
        <More href={`/news?pref=${pref}`}>
          {fbs('All alerts', 'Area: link to the alerts page for this prefecture')}
        </More>
      </div>
    </Card>
  );
};

const Boxes = ({ boxes, prefecture }: Pick<Props, 'boxes' | 'prefecture'>) => (
  <Card title={<fbt desc="Area: donation boxes heading">Donation boxes</fbt>}>
    {boxes.length === 0 ? (
      <Muted>
        {fbs('No donation boxes here yet.', 'Area: no donation boxes in the prefecture')}
      </Muted>
    ) : (
      <ul className="list -mx-4">
        {boxes.map((box) => (
          <li className="list-row items-center" key={box.id}>
            <KindBadge kind={box.kind} />
            <div className="flex min-w-0 flex-col">
              <Link className="link font-medium link-hover" href={`/c/${box.id}`}>
                {box.title}
              </Link>
              {box.place ? <span className="text-xs text-base-content/70">{box.place}</span> : null}
            </div>
            {box.receivedDrops ? (
              <span className="text-sm tabular-nums">
                {formatXrp(BigInt(box.receivedDrops))} XRP
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    )}
    <More href={`/?pref=${encodeURIComponent(prefecture)}#boxes`}>
      {fbs('Donation boxes on the home page', 'Area: link to the filtered home list')}
    </More>
  </Card>
);

// One ledger read per box here (account_objects), at most two at a time; skipped when the area has no box.
const Shops = ({ boxes }: Pick<Props, 'boxes'>) => {
  const client = useClient();
  const network = useNetwork();

  const shops = useLedger(
    boxes.length > 0 ? () => readVerifiedShops(client, boxes) : null,
    boxes.map(({ id }) => id).join(),
  );

  return (
    <Card
      title={
        <span className="flex items-center gap-2">
          <ShieldCheck aria-hidden className="size-5" />
          <fbt desc="Area: verified shops heading">Verified shops</fbt>
        </span>
      }
    >
      {boxes.length === 0 ? (
        <Muted>{fbs('No verified shops here yet.', 'Area: no verified shops')}</Muted>
      ) : (
        <LedgerState read={shops}>
          {(list) =>
            list.length === 0 ? (
              <Muted>{fbs('No verified shops here yet.', 'Area: no verified shops')}</Muted>
            ) : (
              <ul className="list -mx-4">
                {list.map((shop) => (
                  <li className="list-row flex-col gap-1" key={`${shop.issuer}:${shop.subject}`}>
                    <a
                      className="link font-mono text-xs break-all link-hover sm:text-sm"
                      href={explorerAccount(network, shop.subject)}
                      rel="noreferrer"
                      target="_blank"
                    >
                      {shop.subject}
                    </a>
                    <span className="text-xs text-base-content/70">
                      <fbt desc="Area: shop vouched by a donation box">
                        Vouched by{' '}
                        <fbt:param name="box">
                          <Link className="link" href={`/c/${shop.campaignId}`}>
                            {shop.issuerTitle}
                          </Link>
                        </fbt:param>
                      </fbt>
                    </span>
                  </li>
                ))}
              </ul>
            )
          }
        </LedgerState>
      )}
    </Card>
  );
};

const Board = ({ posts, prefecture }: Pick<Props, 'posts' | 'prefecture'>) => (
  <Card
    title={
      <span className="flex items-center gap-2">
        <MessagesSquare aria-hidden className="size-5" />
        <fbt desc="Area: latest board posts heading">Board</fbt>
      </span>
    }
  >
    {posts.length === 0 ? (
      <Muted>{fbs('No posts here yet.', 'Area: no board posts in the prefecture')}</Muted>
    ) : (
      <ul className="list -mx-4">
        {posts.map((post) => (
          <li className="list-row items-start" key={post.id}>
            <span className="badge badge-soft badge-sm">{kindLabels[post.kind]()}</span>
            <p className="text-sm break-words whitespace-pre-line">{post.body}</p>
          </li>
        ))}
      </ul>
    )}
    <More href={`/board?pref=${encodeURIComponent(prefecture)}`}>
      {fbs('Open the board', 'Area: link to the board for this prefecture')}
    </More>
  </Card>
);

const MyArea = ({ prefecture }: Pick<Props, 'prefecture'>) => {
  const saved = useSavedPrefecture();

  return saved === prefecture ? (
    <span className="badge gap-1 badge-soft badge-primary">
      <Star aria-hidden className="size-3" />
      <fbt desc="Area: this prefecture is the one saved on this device">Your area</fbt>
    </span>
  ) : (
    <button
      className={buttonClasses({ className: 'gap-2 sm:btn-sm', variant: 'outline' })}
      onClick={() => savePrefecture(prefecture)}
      type="button"
    >
      <Star aria-hidden className="size-4" />
      <fbt desc="Area: save this prefecture on this device to filter home and alerts">
        Make this my area
      </fbt>
    </button>
  );
};

export default function AreaPage({ alerts, boxes, posts, prefecture }: Props) {
  return (
    <Section
      lead={
        <fbt desc="Area: page lead; the area is saved only on this device">
          Your area is kept only on this device. It filters the home page and alerts.
        </fbt>
      }
      title={<PrefectureName name={prefecture} />}
    >
      <div className="flex flex-wrap items-center gap-3">
        <MyArea prefecture={prefecture} />
        <More href={`/map?pref=${encodeURIComponent(prefecture)}`}>
          {fbs('Shelters on the map', 'Area: link to the shelter map for this prefecture')}
        </More>
        <Link className="inline-flex link items-center gap-1 text-sm" href="/search">
          <MapPin aria-hidden className="size-4" />
          <fbt desc="Area: link to the list of all prefectures">Other areas</fbt>
        </Link>
      </div>
      <div className="grid gap-6 lg:grid-cols-2">
        <Disaster alerts={alerts} prefecture={prefecture} />
        <Boxes boxes={boxes} prefecture={prefecture} />
        <Board posts={posts} prefecture={prefecture} />
        <Shops boxes={boxes} />
      </div>
    </Section>
  );
}
