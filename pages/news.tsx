import { fbs } from 'fbtee';
import { Bell, BellOff, ExternalLink, X } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import cx from '../src/lib/cx.tsx';
import type { Prefecture } from '../src/lib/prefectures.ts';
import usePrefecture from '../src/lib/usePrefecture.ts';
import usePush, { pushSupported } from '../src/lib/usePush.ts';
import { SEVERITY } from '../src/news/feeds.ts';
import useNewsFeed from '../src/news/useNewsFeed.ts';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import PrefectureSelect, { PrefectureName } from '../src/ui/PrefectureSelect.tsx';
import SavedCopyNote from '../src/ui/SavedCopyNote.tsx';
import Section from '../src/ui/Section.tsx';
import type { Props } from './news.server.ts';

const GROUPS = [
  {
    badge: 'badge badge-soft badge-sm whitespace-nowrap badge-error',
    box: 'border-l-4 border-l-error',
    label: () => fbs('Emergency', 'Alerts: group heading for the most severe alerts'),
    severity: SEVERITY.critical,
  },
  {
    badge: 'badge badge-soft badge-sm whitespace-nowrap badge-warning',
    box: 'border-l-4 border-l-warning',
    label: () => fbs('Warnings', 'Alerts: group heading for warnings'),
    severity: SEVERITY.warning,
  },
  {
    badge: 'badge badge-soft badge-sm whitespace-nowrap badge-info',
    box: 'border-l-4 border-l-info',
    label: () => fbs('Information', 'Alerts: group heading for minor information'),
    severity: SEVERITY.info,
  },
] as const;

const time = (ms: number) =>
  new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

// Push support never changes while the page is open.
const noSubscribe = () => () => {};

// Subscribed prefectures ([] = the whole country), kept in this browser so the page can show and edit them.
function PushCard({
  prefecture,
  vapidPublicKey,
}: {
  prefecture: Prefecture | '';
  vapidPublicKey: string;
}) {
  const { choice, error, pending, ready, save: saveChoice, stop } = usePush(vapidPublicKey);
  const subscribed = choice?.prefectures ?? null;
  const disabled = pending || !ready;
  // Choosing areas here is asking for their alerts: without `alerts: true` a first save stored false, and the alert
  // push (`alerts = true` only) skipped this device although the page showed it subscribed.
  const save = (prefectures: Array<Prefecture>) => saveChoice({ alerts: true, prefectures });

  const everywhere = subscribed !== null && subscribed.length === 0;
  const has = prefecture !== '' && subscribed?.includes(prefecture);
  const prefectureLabel = <PrefectureName name={prefecture} />;

  return (
    <Card
      title={
        <>
          <Bell aria-hidden className="size-5" />
          <fbt desc="Alerts: push notification card heading">Notifications</fbt>
        </>
      }
    >
      <p className="text-sm text-base-content/70">
        <fbt desc="Alerts: what gets pushed">
          Only emergencies are sent: intensity 5- or stronger, tsunami warnings, special and level-4
          warnings, and eruption alerts. No account is needed.
        </fbt>
      </p>
      {subscribed === null ? null : (
        <div className="flex flex-wrap gap-2">
          {everywhere ? (
            <span className="badge badge-soft">
              <fbt desc="Alerts: subscribed to the whole country">All of Japan</fbt>
            </span>
          ) : (
            subscribed.map((name) => (
              <span className="badge gap-1 badge-soft" key={name}>
                <PrefectureName name={name} />
                <button
                  aria-label={fbs('Remove', 'Alerts: remove a prefecture from notifications')}
                  className="cursor-pointer"
                  disabled={disabled}
                  onClick={() => {
                    const rest = subscribed.filter((other) => other !== name);
                    void (rest.length > 0 ? save(rest) : stop());
                  }}
                  type="button"
                >
                  <X aria-hidden className="size-3" />
                </button>
              </span>
            ))
          )}
        </div>
      )}
      <div className="flex flex-wrap gap-2">
        {prefecture === '' ? (
          everywhere ? null : (
            <button
              className="btn btn-primary"
              disabled={disabled}
              onClick={() => void save([])}
              type="button"
            >
              <fbt desc="Alerts: subscribe to alerts for all of Japan">
                Notify me for all of Japan
              </fbt>
            </button>
          )
        ) : has || everywhere ? null : (
          <button
            className="btn btn-primary"
            disabled={disabled}
            onClick={() => void save([...(subscribed ?? []), prefecture])}
            type="button"
          >
            <fbt desc="Alerts: subscribe to one prefecture">
              Notify me for <fbt:param name="prefecture">{prefectureLabel}</fbt:param>
            </fbt>
          </button>
        )}
        {subscribed === null ? null : (
          <button
            className="btn btn-ghost"
            disabled={disabled}
            onClick={() => void stop()}
            type="button"
          >
            <BellOff aria-hidden className="size-4" />
            <fbt desc="Alerts: turn notifications off">Stop notifications</fbt>
          </button>
        )}
      </div>
      <ErrorText error={error} />
    </Card>
  );
}

export default function NewsPage({ vapidPublicKey }: Props) {
  const { prefecture, save } = usePrefecture();

  const feed = useNewsFeed(prefecture);

  const canPush = useSyncExternalStore(noSubscribe, pushSupported, () => false);

  return (
    <Section
      lead={
        <fbt desc="Alerts: page intro">
          Official warnings and earthquake reports from the Japan Meteorological Agency and damage
          reports from the Fire and Disaster Management Agency, updated every 5 minutes. Always
          check the official page before acting.
        </fbt>
      }
      title={<fbt desc="Alerts: page heading">Alerts</fbt>}
    >
      <div className="flex flex-col gap-6">
        <fieldset className="fieldset max-w-xs">
          <legend className="fieldset-legend">
            <fbt desc="Alerts: prefecture picker label">Prefecture</fbt>
          </legend>
          <PrefectureSelect
            className="select"
            empty={fbs('All of Japan', 'Alerts: no prefecture filter')}
            label={fbs('Prefecture', 'Alerts: prefecture picker label')}
            onChange={save}
            value={prefecture}
          />
        </fieldset>
        <div className="grid gap-6 lg:grid-cols-3 lg:items-start">
          <div className="flex min-w-0 flex-col gap-6 lg:col-span-2">
            {feed.status === 'error' || (feed.status === 'ready' && feed.failed) ? (
              <div className="alert alert-soft alert-warning" role="alert">
                <fbt desc="Alerts: list could not load">
                  Alerts could not be loaded. Check the official pages below.
                </fbt>
              </div>
            ) : null}
            <SavedCopyNote at={feed.status === 'ready' ? feed.saved : null} />
            {feed.status === 'loading' ? (
              <div aria-busy className="flex flex-col gap-2" role="status">
                <span className="sr-only">{fbs('Loading', 'Alerts: loading label')}</span>
                <div aria-hidden className="h-16 w-full skeleton" />
                <div aria-hidden className="h-16 w-full skeleton" />
              </div>
            ) : feed.status === 'error' ? null : feed.items.length === 0 ? (
              <div className="alert alert-soft alert-success">
                <fbt desc="Alerts: nothing in the last 30 days">
                  No warnings or notable earthquakes in the last 30 days.
                </fbt>
              </div>
            ) : (
              GROUPS.map(({ badge, box, label, severity }) => {
                const group = feed.items.filter((item) => item.severity === severity);

                return group.length === 0 ? null : (
                  <section className="flex flex-col gap-2" key={severity}>
                    <h2 className="flex items-center gap-2 text-lg font-semibold">
                      <span className={badge}>{group.length}</span>
                      {label()}
                    </h2>
                    <ul className="timeline timeline-vertical timeline-compact">
                      {group.map((item, index) => (
                        <li key={item.id}>
                          {index > 0 ? <hr /> : null}
                          <div className="timeline-middle">
                            <span
                              aria-hidden
                              className={cx('block size-3 rounded-full p-0', badge)}
                            />
                          </div>
                          <div className={cx('timeline-end mb-4 w-full min-w-0 timeline-box', box)}>
                            <time
                              className="text-xs text-base-content/70"
                              dateTime={new Date(item.publishedAt).toISOString()}
                            >
                              {time(item.publishedAt)}
                            </time>
                            <h3 className="text-base font-semibold break-words">{item.title}</h3>
                            <p className="text-sm break-words whitespace-pre-line">
                              {item.summary}
                            </p>
                            <div className="mt-2 flex flex-wrap items-center gap-2">
                              {item.prefectures.slice(0, 8).map((name) => (
                                <span className="badge badge-outline badge-sm" key={name}>
                                  {name}
                                </span>
                              ))}
                              {item.prefectures.length > 8 ? (
                                <span className="badge badge-outline badge-sm">
                                  +{item.prefectures.length - 8}
                                </span>
                              ) : null}
                              <a
                                className="inline-flex link items-center gap-1 text-sm"
                                href={item.url}
                                rel="noopener noreferrer"
                                target="_blank"
                              >
                                <fbt desc="Alerts: link to the official source of one alert">
                                  Official source
                                </fbt>
                                <ExternalLink aria-hidden className="size-3" />
                              </a>
                            </div>
                          </div>
                        </li>
                      ))}
                    </ul>
                  </section>
                );
              })
            )}
          </div>
          <div className="flex min-w-0 flex-col gap-6">
            {canPush && vapidPublicKey ? (
              <PushCard prefecture={prefecture} vapidPublicKey={vapidPublicKey} />
            ) : null}
            <p className="text-xs text-base-content/70">
              出典：気象庁ホームページ（
              <a
                className="link"
                href="https://www.data.jma.go.jp/developer/xml/feed/extra.xml"
                rel="noopener noreferrer"
                target="_blank"
              >
                防災情報XML
              </a>
              、
              <a
                className="link"
                href="https://www.jma.go.jp/bosai/map.html#contents=earthquake_map"
                rel="noopener noreferrer"
                target="_blank"
              >
                地震情報
              </a>
              ）、消防庁ホームページ（
              <a
                className="link"
                href="https://www.fdma.go.jp/disaster/info/"
                rel="noopener noreferrer"
                target="_blank"
              >
                災害情報一覧
              </a>
              ）を加工して作成。
              <fbt desc="Alerts: evacuation orders are not covered">
                Evacuation orders come from your city or town; follow its announcements.
              </fbt>
            </p>
          </div>
        </div>
      </div>
    </Section>
  );
}
