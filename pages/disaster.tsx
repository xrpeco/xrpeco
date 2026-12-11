import { fbs } from 'fbtee';
import { useSetAtom } from 'jotai';
import { Bell, ExternalLink, MapPin, RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import * as v from 'valibot';
import {
  intensityLabel,
  type DisasterReport,
  type Quake,
  type Section as SourceSection,
  type Tsunami,
  type Warning,
} from '../src/disaster/disaster.ts';
import { loadReport } from '../src/disaster/disasterFeed.ts';
import { disasterReportSchema } from '../src/disaster/reportSchema.ts';
import {
  activeTsunamiAreas,
  intensityClass,
  isStale,
  jmaWarningPage,
  levelClass,
  savedFor,
  shortTime,
  tsunamiBadgeTone,
  withSaved,
} from '../src/disaster/reportView.ts';
import cx from '../src/lib/cx.tsx';
import { asPrefecture, PREFECTURES, type Prefecture } from '../src/lib/prefectures.ts';
import { storedAtom, useStored } from '../src/lib/storage.ts';
import useOnline from '../src/lib/useOnline.ts';
import usePrefecture from '../src/lib/usePrefecture.ts';
import Card from '../src/ui/Card.tsx';
import { NO_ZOOM } from '../src/ui/Input.tsx';
import { PrefectureList } from '../src/ui/PrefectureSelect.tsx';
import Section from '../src/ui/Section.tsx';

const REPORT_KEY = 'eco:disaster';
const REFRESH_MS = 300_000;
const QUAKES_SHOWN = 5;

// Outside the components: the clock is read once per render of a source line.
const staleNow = (fetchedAt: number) => isStale(fetchedAt, Date.now());

type JmaData = NonNullable<DisasterReport['jma']>['data'];
type P2pData = NonNullable<DisasterReport['p2p']>['data'];

// The last report, kept for offline visits and shared with other tabs.
const savedReportAtom = storedAtom<DisasterReport | null>(
  REPORT_KEY,
  v.nullable(disasterReportSchema),
  null,
);

// 'None' is left out: "no tsunami" on every row is noise; the row shows only notes that matter.
const tsunamiNotes = new Map([
  ['Checking', () => fbs('Tsunami: being assessed', 'Disaster: quake tsunami comment')],
  [
    'NonEffective',
    () => fbs('Slight sea-level change, no damage expected', 'Disaster: quake tsunami comment'),
  ],
  ['Unknown', () => fbs('Tsunami: unknown', 'Disaster: quake tsunami comment')],
  ['Warning', () => fbs('Tsunami warning issued', 'Disaster: quake tsunami comment')],
  ['Watch', () => fbs('Tsunami advisory issued', 'Disaster: quake tsunami comment')],
]);

const tsunamiGrades = new Map([
  ['MajorWarning', () => fbs('Major tsunami warning', 'Disaster: tsunami grade')],
  ['Warning', () => fbs('Tsunami warning', 'Disaster: tsunami grade')],
  ['Watch', () => fbs('Tsunami advisory', 'Disaster: tsunami grade')],
]);

const IntensityBox = ({ scale }: { scale: number }) => (
  <div
    aria-label={`${fbs('Intensity', 'Disaster: seismic intensity, read aloud before the value')} ${intensityLabel(scale)}`}
    className={cx(
      'flex w-12 shrink-0 flex-col items-center rounded-box py-1',
      intensityClass(scale),
    )}
    role="img"
  >
    <span className="text-[0.625rem] leading-none">
      <fbt desc="Disaster: short label above the seismic intensity number (Japanese: 震度)">
        Int.
      </fbt>
    </span>
    <span className="text-lg leading-tight font-bold">
      {scale === -1 ? '?' : scale === 46 ? '5弱+' : intensityLabel(scale)}
    </span>
  </div>
);

const QuakeRow = ({ prefecture, quake }: { prefecture: Prefecture; quake: Quake }) => {
  const note = tsunamiNotes.get(quake.tsunami);

  return (
    <li className="list-row items-center px-0 py-2">
      <IntensityBox scale={quake.maxScale} />
      <div className="min-w-0">
        <div className="truncate font-medium">
          {quake.hypocenter ?? fbs('Hypocentre unknown', 'Disaster: quake hypocentre')}
        </div>
        <div className="text-xs text-base-content/70">
          {shortTime(quake.time)}
          {quake.magnitude === null ? null : ` · M${quake.magnitude.toFixed(1)}`}
          {quake.depth === null ? null : ` · ${quake.depth} km`}
        </div>
        {note ? <div className="text-xs font-medium">{note()}</div> : null}
      </div>
      {quake.prefectures.includes(prefecture) ? (
        <span className="badge shrink-0 badge-soft badge-sm">
          <fbt desc="Disaster: badge on a quake that was felt in the chosen prefecture">
            Felt here
          </fbt>
        </span>
      ) : null}
    </li>
  );
};

const WarningRow = ({ warning }: { warning: Warning }) => (
  <li className="list-row flex-col gap-1 px-0 py-2">
    <div className="flex flex-wrap items-center gap-2">
      <span className={levelClass(warning.level)}>{warning.name}</span>
      {warning.fresh ? (
        <span className="badge badge-soft badge-sm">
          <fbt desc="Disaster: badge on a warning newly issued in this report">New</fbt>
        </span>
      ) : null}
    </div>
    <div className="text-sm">{warning.areas.join('、')}</div>
  </li>
);

const TsunamiRow = ({ tsunami }: { tsunami: Tsunami }) => (
  <li className="flex flex-col gap-2 border-b border-base-300 pb-3 last:border-0">
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>{tsunami.time}</span>
      {tsunami.cancelled ? (
        <span className="badge badge-ghost">
          <fbt desc="Disaster: tsunami forecast cancelled">Cancelled</fbt>
        </span>
      ) : null}
    </div>
    {tsunami.areas.length === 0 ? null : (
      <ul className="flex flex-col gap-1">
        {tsunami.areas.map((area) => (
          <li className="flex flex-wrap items-center gap-2 text-sm" key={area.name}>
            <span className={area.grade === 'Watch' ? 'badge badge-warning' : 'badge badge-error'}>
              {tsunamiGrades.get(area.grade)?.() ?? area.grade}
            </span>
            <span className="font-medium">{area.name}</span>
            {area.maxHeight ? <span>{area.maxHeight}</span> : null}
            {area.firstHeight ? (
              <span className="text-base-content/70">{area.firstHeight}</span>
            ) : null}
            {area.immediate ? (
              <span className="badge badge-sm badge-error">
                <fbt desc="Disaster: tsunami arriving immediately">Immediate</fbt>
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    )}
  </li>
);

const Empty = ({ children }: { children: string }) => (
  <p className="text-sm text-base-content/70">{children}</p>
);

// Each class is one block of the loaded card (list, notes, source line) at its usual height, spaced like the
// card body (gap-4), so the cards below do not jump when the report arrives.
const Skeleton = ({ blocks }: { blocks: ReadonlyArray<string> }) => (
  <div aria-busy className="flex flex-col gap-4" role="status">
    <span className="sr-only">{fbs('Loading', 'Disaster: loading label')}</span>
    {blocks.map((block) => (
      <div aria-hidden className={cx('skeleton', block)} key={block} />
    ))}
  </div>
);

const SOURCE_LINE = 'h-4 w-2/3';

// Until the data arrives, show a skeleton while loading and nothing once a failed load is final.
const withData = <T,>(
  data: T | undefined,
  loading: boolean,
  blocks: ReadonlyArray<string>,
  render: (data: T) => ReactNode,
) => (data !== undefined ? render(data) : loading ? <Skeleton blocks={blocks} /> : null);

const Official = ({ children, href }: { children: ReactNode; href: string }) => (
  <a
    className="inline-flex link items-center gap-1"
    href={href}
    rel="noopener noreferrer"
    target="_blank"
  >
    {children}
    <ExternalLink aria-hidden className="size-3" />
  </a>
);

// Source and age per section, so a stale copy kept from a failed fetch is visible as such.
const SourceLine = ({
  href,
  name,
  section,
}: {
  href: string;
  name: string;
  section: SourceSection<unknown>;
}) => (
  <p
    className={cx(
      'text-xs',
      // Read at render: the page re-renders on each refresh (REFRESH_MS), which is all the precision needed.
      !section || staleNow(section.fetchedAt) ? 'text-warning' : 'text-base-content/70',
    )}
  >
    {section ? (
      <>
        <Official href={href}>{name}</Official>{' '}
        <fbt desc="Disaster: when a section's data was fetched, after the source name">
          fetched{' '}
          <fbt:param name="time">
            {new Date(section.fetchedAt).toLocaleString(undefined, {
              dateStyle: 'medium',
              timeStyle: 'short',
            })}
          </fbt:param>
        </fbt>
      </>
    ) : (
      <fbt desc="Disaster: an official source (a link) could not be reached and nothing is saved">
        <fbt:param name="source">
          <Official href={href}>{name}</Official>
        </fbt:param>{' '}
        could not be reached. Try again later.
      </fbt>
    )}
  </p>
);

const JMA_QUAKE_PAGE = 'https://www.jma.go.jp/bosai/map.html#contents=earthquake_map';
const JMA_TSUNAMI_PAGE = 'https://www.jma.go.jp/bosai/map.html#contents=tsunami';
const P2P_PAGE = 'https://www.p2pquake.net/';

const P2pSource = ({ section }: { section: SourceSection<unknown> }) => (
  <SourceLine
    href={P2P_PAGE}
    name={fbs(
      'P2P Earthquake Information',
      'Disaster: source name, the P2PQuake service (Japanese: P2P地震情報)',
    )}
    section={section}
  />
);

const ControlBar = ({
  loading,
  online,
  onChoose,
  onRefresh,
  prefecture,
}: {
  loading: boolean;
  online: boolean;
  onChoose: (value: string) => void;
  onRefresh: () => void;
  prefecture: Prefecture;
}) => (
  <div className="flex flex-wrap items-end gap-2">
    <fieldset className="fieldset w-full sm:w-auto">
      <legend className="fieldset-legend">
        <fbt desc="Disaster: prefecture picker label">Prefecture</fbt>
      </legend>
      <select
        aria-label={fbs('Prefecture', 'Disaster: prefecture picker label')}
        className={cx('select', NO_ZOOM)}
        onChange={(event) => onChoose(event.target.value)}
        value={prefecture}
      >
        {PREFECTURES.map((name) => (
          <option key={name} value={name}>
            {name}
          </option>
        ))}
      </select>
    </fieldset>
    <button
      className="btn btn-ghost"
      disabled={loading || !online}
      onClick={onRefresh}
      type="button"
    >
      <RefreshCw aria-hidden className="size-4" />
      <fbt desc="Disaster: refresh button">Refresh</fbt>
    </button>
    <a className="btn btn-outline" href={`/map?pref=${encodeURIComponent(prefecture)}`}>
      <MapPin aria-hidden className="size-4" />
      <fbt desc="Disaster: link to the shelter map">Find shelters</fbt>
    </a>
    <a className="btn btn-outline" href={`/news?pref=${encodeURIComponent(prefecture)}`}>
      <Bell aria-hidden className="size-4" />
      <fbt desc="Disaster: link to the alert timeline and push notifications">Alerts</fbt>
    </a>
  </div>
);

const ErrorAlert = ({
  hasReport,
  online,
  onRetry,
}: {
  hasReport: boolean;
  online: boolean;
  onRetry: () => void;
}) => (
  <div className="alert alert-soft alert-warning" role="alert">
    <TriangleAlert aria-hidden className="size-5" />
    <span>
      {hasReport
        ? fbs(
            'Could not reach the server. Showing the last saved information.',
            'Disaster: offline with saved data',
          )
        : fbs(
            'Could not load disaster information. Check your connection.',
            'Disaster: load failed without saved data',
          )}
    </span>
    <button className="btn sm:btn-sm" disabled={!online} onClick={onRetry} type="button">
      <fbt desc="Disaster: retry button">Try again</fbt>
    </button>
  </div>
);

const WarningsCard = ({
  jma,
  loading,
  report,
}: {
  jma: JmaData | undefined;
  loading: boolean;
  report: DisasterReport | null;
}) => {
  const warnings = jma?.warnings ?? [];

  return (
    <Card
      title={
        <>
          <fbt desc="Disaster: JMA warnings heading">Warnings and advisories</fbt>
          {warnings.length > 0 ? (
            <span
              className={cx(
                levelClass(Math.max(...warnings.map((warning) => warning.level))),
                'badge-sm tabular-nums',
              )}
            >
              {warnings.length}
            </span>
          ) : null}
        </>
      }
    >
      {withData(
        jma,
        loading,
        ['h-24', 'h-10', 'h-4 w-1/3', SOURCE_LINE],
        ({ headlines, reportedAt }) => (
          <>
            {warnings.length === 0 ? (
              <Empty>
                {fbs('No warnings or advisories in effect.', 'Disaster: no JMA warnings')}
              </Empty>
            ) : (
              <ul className="list">
                {warnings.map((warning, index) => (
                  // Feed rows have no id and no state; the index only tells apart two reports with the same time.
                  // react-doctor-disable-next-line react-doctor/no-array-index-as-key
                  <WarningRow key={`${warning.name}-${index}`} warning={warning} />
                ))}
              </ul>
            )}
            {headlines.map((headline) => (
              <p className="text-sm text-base-content/80" key={headline}>
                {headline}
              </p>
            ))}
            {reportedAt ? (
              <p className="text-xs text-base-content/70">
                <fbt desc="Disaster: JMA report time">
                  JMA report:{' '}
                  <fbt:param name="time">
                    {new Date(reportedAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                      timeZone: 'Asia/Tokyo',
                    })}
                  </fbt:param>
                </fbt>
              </p>
            ) : null}
          </>
        ),
      )}
      {report ? (
        <SourceLine
          href={jmaWarningPage(report.office)}
          name={fbs('JMA', 'Disaster: source name, Japan Meteorological Agency (Japanese: 気象庁)')}
          section={report.jma}
        />
      ) : null}
    </Card>
  );
};

const TsunamiCard = ({
  loading,
  p2p,
  report,
}: {
  loading: boolean;
  p2p: P2pData | undefined;
  report: DisasterReport | null;
}) => {
  const tsunamiAreas = activeTsunamiAreas(p2p?.tsunamis ?? []);

  return (
    <Card
      stretch={false}
      title={
        <>
          <fbt desc="Disaster: tsunami forecasts heading">Tsunami forecasts</fbt>
          {tsunamiAreas.length > 0 ? (
            <span className={cx('badge badge-sm tabular-nums', tsunamiBadgeTone(tsunamiAreas))}>
              {tsunamiAreas.length}
            </span>
          ) : null}
        </>
      }
    >
      {withData(p2p, loading, ['h-5', SOURCE_LINE], ({ tsunamis }) =>
        tsunamis.length === 0 ? (
          <Empty>
            {fbs('No tsunami forecasts in recent reports.', 'Disaster: no tsunami forecasts')}
          </Empty>
        ) : (
          <ul className="flex flex-col gap-3">
            {tsunamis.map((tsunami, index) => (
              // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- read-only feed without stable item ids; index disambiguates identical timestamps
              <TsunamiRow key={`${tsunami.time}-${index}`} tsunami={tsunami} />
            ))}
          </ul>
        ),
      )}
      {report ? <P2pSource section={report.p2p} /> : null}
    </Card>
  );
};

const EewCard = ({
  loading,
  p2p,
  report,
}: {
  loading: boolean;
  p2p: P2pData | undefined;
  report: DisasterReport | null;
}) => (
  <Card
    stretch={false}
    title={<fbt desc="Disaster: earthquake early warnings heading">Earthquake early warnings</fbt>}
  >
    {withData(p2p, loading, ['h-5', SOURCE_LINE], ({ eews }) =>
      eews.length === 0 ? (
        <Empty>{fbs('No early warnings in recent reports.', 'Disaster: no early warnings')}</Empty>
      ) : (
        <ul className="list">
          {eews.map((eew, index) => (
            // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- read-only feed without stable item ids; index disambiguates identical timestamps
            <li className="list-row items-center px-0 py-2" key={`${eew.time}-${index}`}>
              <div className="list-col-grow min-w-0">
                <div className="truncate font-medium">
                  {eew.hypocenter ?? fbs('Hypocentre unknown', 'Disaster: quake hypocentre')}
                  {eew.magnitude === null ? null : ` M${eew.magnitude.toFixed(1)}`}
                </div>
                <div className="text-xs text-base-content/70">{shortTime(eew.time)}</div>
                <div className="text-xs">
                  <PrefectureList names={eew.prefectures} />
                </div>
              </div>
              {eew.cancelled ? (
                <span className="badge shrink-0 badge-ghost">
                  <fbt desc="Disaster: early warning cancelled">Cancelled</fbt>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ),
    )}
    {report ? <P2pSource section={report.p2p} /> : null}
  </Card>
);

const QuakesCard = ({
  loading,
  p2p,
  prefecture,
  report,
}: {
  loading: boolean;
  p2p: P2pData | undefined;
  prefecture: Prefecture;
  report: DisasterReport | null;
}) => {
  const quakes = p2p?.quakes ?? [];

  return (
    <Card title={<fbt desc="Disaster: recent earthquakes heading">Recent earthquakes</fbt>}>
      {withData(p2p, loading, ['h-70.5', 'h-13', SOURCE_LINE], () =>
        quakes.length === 0 ? (
          <Empty>{fbs('No recent earthquake reports.', 'Disaster: no quakes')}</Empty>
        ) : (
          <>
            <ul className="list">
              {quakes.slice(0, QUAKES_SHOWN).map((quake, index) => (
                <QuakeRow
                  // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- read-only feed without stable item ids; index disambiguates identical timestamps
                  key={`${quake.time}-${index}`}
                  prefecture={prefecture}
                  quake={quake}
                />
              ))}
            </ul>
            {quakes.length > QUAKES_SHOWN ? (
              <details className="collapse-arrow collapse bg-base-200">
                <summary className="collapse-title text-sm">
                  <fbt desc="Disaster: expands the older earthquakes">
                    Show <fbt:param name="count">{quakes.length - QUAKES_SHOWN}</fbt:param> older
                  </fbt>
                </summary>
                <ul className="collapse-content list">
                  {quakes.slice(QUAKES_SHOWN).map((quake, index) => (
                    <QuakeRow
                      // react-doctor-disable-next-line react-doctor/no-array-index-as-key -- read-only feed without stable item ids; index disambiguates identical timestamps
                      key={`${quake.time}-${index}`}
                      prefecture={prefecture}
                      quake={quake}
                    />
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        ),
      )}
      {report ? <P2pSource section={report.p2p} /> : null}
    </Card>
  );
};

const OfficialCard = ({ office }: { office: string | undefined }) => (
  <Card title={<fbt desc="Disaster: official sources heading">Official information</fbt>}>
    <ul className="grid gap-x-2 text-sm sm:grid-cols-2 [&_a]:min-h-11">
      <li>
        <Official href={jmaWarningPage(office)}>
          <fbt desc="Disaster: official link, JMA weather warnings (Japanese: 気象庁 警報・注意報)">
            JMA warnings and advisories
          </fbt>
        </Official>
      </li>
      <li>
        <Official href={JMA_QUAKE_PAGE}>
          <fbt desc="Disaster: official link, JMA earthquake page (Japanese: 気象庁 地震情報)">
            JMA earthquake information
          </fbt>
        </Official>
      </li>
      <li>
        <Official href={JMA_TSUNAMI_PAGE}>
          <fbt desc="Disaster: official link, JMA tsunami page (Japanese: 気象庁 津波情報)">
            JMA tsunami information
          </fbt>
        </Official>
      </li>
      <li>
        <Official href="https://www.bousai.go.jp/">
          <fbt desc="Disaster: official link, the national disaster management site bousai.go.jp (Japanese: 防災情報のページ, run by 防災庁)">
            Disaster management information (bousai.go.jp)
          </fbt>
        </Official>
      </li>
      <li>
        <Official href="https://www.bousai.go.jp/taisaku/kyuujo/kyuujo_tekiyou.html">
          <fbt desc="Disaster: official link, where the Disaster Relief Act applies (Japanese: 災害救助法の適用状況)">
            Disaster Relief Act in effect
          </fbt>
        </Official>
      </li>
      <li>
        <Official href="https://www.kokuminhogo.go.jp/kokuminaction/jalert.html">
          <fbt desc="Disaster: official link, J-Alert on the civil protection portal (Japanese: Jアラート（国民保護ポータル）)">
            J-Alert (civil protection portal)
          </fbt>
        </Official>
      </li>
    </ul>
    <p className="text-xs text-base-content/70">
      <fbt desc="Disaster: data attribution">
        Warnings come from the Japan Meteorological Agency; earthquakes, tsunami forecasts and early
        warnings via P2P Earthquake Information. Always follow official announcements.
      </fbt>
    </p>
  </Card>
);

export default function DisasterPage() {
  const online = useOnline();
  const { prefecture: resolved, save } = usePrefecture();
  const prefecture = resolved || '東京都';

  const saved = useStored(savedReportAtom);
  const setSaved = useSetAtom(savedReportAtom);
  // The prefecture whose last load failed, so switching prefecture clears the old failure.
  const [failed, setFailed] = useState<string | null>(null);
  const error = failed === prefecture;
  const [refreshes, setRefreshes] = useState(0);

  const report = savedFor(saved, prefecture);

  const loading = !report && !error;

  useEffect(() => {
    let stopped = false;

    const load = async (fresh: boolean) => {
      try {
        const next = await loadReport(prefecture, fresh);

        if (!stopped) {
          // The functional update merges with the latest saved copy, not the one this effect started with.
          setSaved((latest) => withSaved(next, latest));
          setFailed(null);
        }
      } catch {
        if (!stopped) {
          setFailed(prefecture);
        }
      }
    };

    // A tap on Refresh must reach the server; arriving from the map may reuse its minute-old report.
    void load(refreshes > 0);

    const timer = setInterval(() => {
      if (document.visibilityState === 'visible' && navigator.onLine) {
        void load(true);
      }
    }, REFRESH_MS);

    return () => {
      stopped = true;
      clearInterval(timer);
    };
  }, [prefecture, refreshes, setSaved]);

  const refresh = () => setRefreshes((count) => count + 1);

  const choose = (value: string) => {
    const next = asPrefecture(value);

    if (next) {
      save(next);
    }
  };

  return (
    <Section title={<fbt desc="Disaster: page heading">Disaster information</fbt>}>
      <div className="flex flex-col gap-6">
        <ControlBar
          loading={loading}
          online={online}
          onChoose={choose}
          onRefresh={refresh}
          prefecture={prefecture}
        />
        <p className="text-sm text-base-content/70">
          <fbt desc="Disaster: how often the page refreshes">
            Refreshes every 5 minutes while open.
          </fbt>
        </p>
        {error ? (
          <ErrorAlert hasReport={report !== null} online={online} onRetry={refresh} />
        ) : null}
        <div className="grid gap-6 lg:grid-cols-3">
          <WarningsCard jma={report?.jma?.data} loading={loading} report={report} />
          <TsunamiCard loading={loading} p2p={report?.p2p?.data} report={report} />
          <EewCard loading={loading} p2p={report?.p2p?.data} report={report} />
        </div>
        <QuakesCard
          loading={loading}
          p2p={report?.p2p?.data}
          prefecture={prefecture}
          report={report}
        />
        {report && report.campaigns.length > 0 ? (
          <Card title={<fbt desc="Disaster: SONAE campaigns heading">Preparedness funds here</fbt>}>
            <ul className="flex flex-wrap gap-2">
              {report.campaigns.map(({ id, title }) => (
                <li key={id}>
                  <a className="btn btn-outline sm:btn-sm" href={`/c/${id}`}>
                    {title}
                  </a>
                </li>
              ))}
            </ul>
          </Card>
        ) : null}
        <OfficialCard office={report?.office} />
      </div>
    </Section>
  );
}
