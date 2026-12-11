import { Link } from '@void/react';
import { fbs } from 'fbtee';
import {
  Bot,
  ChevronRight,
  CirclePlus,
  HandCoins,
  HeartHandshake,
  ListChecks,
  Map,
  ShieldCheck,
  Siren,
} from 'lucide-react';
import { useQueryState } from 'nuqs';
import { useState, useTransition } from 'react';
import { ConnectionRef, useLiveListView, useRequest, useViews, view } from 'react-fate';
import type { Campaign } from '../src/fate/server.ts';
import { hazardForAlerts } from '../src/geo/geo.ts';
import cx from '../src/lib/cx.tsx';
import type { Prefecture } from '../src/lib/prefectures.ts';
import { prefParser, savePrefecture, useSavedPrefecture } from '../src/lib/usePrefecture.ts';
import useDisasterMode from '../src/news/disasterMode.ts';
import type { NewsEntry } from '../src/news/feeds.ts';
import { buttonClasses } from '../src/ui/Button.tsx';
import CampaignCard, { CampaignCardView, CardTotalsView } from '../src/ui/CampaignCard.tsx';
import EcoMark from '../src/ui/EcoMark.tsx';
import { CheckBox } from '../src/ui/Input.tsx';
import { OfflineLink } from '../src/ui/nav.tsx';
import OfflineReadiness from '../src/ui/OfflineReadiness.tsx';
import PrefectureSelect from '../src/ui/PrefectureSelect.tsx';
import Section from '../src/ui/Section.tsx';
import { BATCH_MAX } from '../src/xrpl/batch.ts';
import { formatXrp } from '../src/xrpl/network.ts';
import type { Props } from './index.server.ts';

// Narrower than CampaignCardView so edits to a card's title or description only re-render that card.
const CampaignListMetaView = view<Campaign>()({
  id: true,
  kind: true,
  ledger: CardTotalsView,
});

const CampaignConnectionView = {
  args: { first: 24 },
  items: {
    node: view<Campaign>()({
      ...CampaignCardView,
      ...CampaignListMetaView,
    }),
  },
  pagination: { hasNext: true },
};

const Hero = () => (
  <div className="relative isolate hero justify-items-start overflow-hidden rounded-box border border-base-300 bg-base-100 bg-[radial-gradient(ellipse_at_top_right,color-mix(in_oklab,var(--color-secondary)_12%,transparent),transparent_60%)]">
    <EcoMark className="pointer-events-none absolute -top-6 -right-10 -z-10 size-40 text-secondary/10 sm:size-64" />
    <div className="hero-content max-w-none flex-col items-start gap-3 px-5 py-5 sm:px-8 sm:py-8">
      <span className="badge h-auto min-h-6 w-fit badge-soft py-1 whitespace-normal badge-primary max-sm:hidden">
        <ShieldCheck aria-hidden className="size-3.5 shrink-0" />
        <fbt desc="Home: hero badge">Checked on the public XRP Ledger</fbt>
      </span>
      <h1 className="font-display text-2xl leading-tight font-semibold tracking-tight break-words sm:text-4xl">
        <fbt desc="Home: hero headline">
          Disaster relief and giving, verifiable on the public ledger.
        </fbt>
      </h1>
      <p className="max-w-2xl text-sm text-base-content/75 sm:text-base">
        <fbt desc="Home: eko line 2">
          Funds move directly on the public XRP Ledger—not through our account—so anyone can check
          what arrived and what returned.
        </fbt>
      </p>
      <ul className="grid w-full gap-1.5 text-sm sm:grid-cols-3 sm:gap-2">
        <li className="flex gap-2 sm:flex-col sm:gap-0 sm:rounded-box sm:border sm:border-base-300 sm:bg-base-100/70 sm:p-3">
          <span className="min-w-12 shrink-0 font-semibold">
            <fbt desc="Home: pillar name, safe">Safe</fbt>
          </span>
          <span>
            <fbt desc="Home: pillar text, safe">
              Your keys never leave your device. The AI never signs. The server never holds your
              money.
            </fbt>
          </span>
        </li>
        <li className="flex gap-2 sm:flex-col sm:gap-0 sm:rounded-box sm:border sm:border-base-300 sm:bg-base-100/70 sm:p-3">
          <span className="min-w-12 shrink-0 font-semibold">
            <fbt desc="Home: pillar name, open">Open</fbt>
          </span>
          <span>
            <fbt desc="Home: pillar text, open">
              Anyone can verify every balance, receipt, and payout on the public ledger.
            </fbt>
          </span>
        </li>
        <li className="flex gap-2 sm:flex-col sm:gap-0 sm:rounded-box sm:border sm:border-base-300 sm:bg-base-100/70 sm:p-3">
          <span className="min-w-12 shrink-0 font-semibold">
            <fbt desc="Home: pillar name, direct">Direct</fbt>
          </span>
          <span>
            <fbt desc="Home: pillar text, direct">
              Fees from 0.00001 XRP, no middleman, works offline, and unclaimed relief returns.
            </fbt>
          </span>
        </li>
      </ul>
      <div className="flex flex-wrap gap-2">
        <a className={buttonClasses({ className: 'gap-2' })} href="#boxes">
          <fbt desc="Home: campaign list heading">Donation boxes</fbt>
        </a>
        <OfflineLink
          className={buttonClasses({ className: 'gap-2', variant: 'outline' })}
          href="/anpi"
        >
          <HeartHandshake aria-hidden className="size-4" />
          <fbt desc="Nav: report or check safety">Safety check</fbt>
        </OfflineLink>
        <Link className={buttonClasses({ className: 'gap-2', variant: 'ghost' })} href="/new">
          <CirclePlus aria-hidden className="size-4" />
          <fbt desc="Home: create campaign button">Open a donation box</fbt>
        </Link>
      </div>
    </div>
  </div>
);

const EkoinNote = () => (
  <div className="rounded-box border border-base-300 bg-base-100 px-5 py-4">
    <div className="flex items-start gap-3">
      <EcoMark className="mt-0.5 size-8 shrink-0 text-secondary" />
      <div className="flex min-w-0 flex-1 flex-col gap-1.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-base font-semibold">
            <fbt desc="Home: origin of the name xrpeco / Ekoin">Why “xrpeco” (回向 · Ekō)</fbt>
          </h2>
          <Link className="link text-xs font-medium link-primary" href="/relief">
            <fbt desc="Home: link from Ekoin story to the disaster relief page">
              See time-bound disaster relief →
            </fbt>
          </Link>
        </div>
        <p className="text-sm leading-relaxed text-base-content/80">
          <fbt desc="Home: concise explanation linking Ekō to xrpeco's open-ledger relief design">
            Ekō (回向) means turning goodwill outward so help keeps circulating to whoever needs it.
            xrpeco puts that principle on the XRP Ledger: support reaches people directly without a
            middleman, unclaimed grants return on-ledger to help the next household, and offline QR
            codes keep safety reports and payments moving even without signal.
          </fbt>
        </p>
      </div>
    </div>
  </div>
);

const AgentCard = () => (
  <Link
    className="group card border-base-300 bg-base-100 transition card-sm card-border hover:border-primary/40 hover:bg-base-200/60 hover:shadow-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none"
    href="/agent"
  >
    <div className="card-body flex-row items-center gap-3">
      <Bot aria-hidden className="size-8 shrink-0 text-primary" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="font-semibold">
          <fbt desc="Home: agent entry card title">Ask the agent</fbt>
        </span>
        <span className="text-sm text-base-content/70">
          <fbt desc="Home: agent entry card text">
            Not sure where to start? Ask where to give, how to report safety, or how to pay offline.
          </fbt>
        </span>
      </span>
      <ChevronRight
        aria-hidden
        className="size-5 shrink-0 opacity-60 transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none"
      />
    </div>
  </Link>
);

const bigAction =
  'flex min-h-20 flex-col items-center justify-center gap-1.5 rounded-box p-3 text-center font-semibold transition hover:brightness-95 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary motion-reduce:transition-none';

// Disaster mode: the alert first, then what a person in the area needs; giving moves below.
const DisasterTop = ({
  alerts,
  preview,
}: {
  alerts: ReadonlyArray<NewsEntry>;
  preview: boolean;
}) => {
  const [latest] = alerts;

  return (
    <div className="flex flex-col gap-4">
      <div className="alert items-start alert-error" role="alert">
        <Siren aria-hidden className="size-6 shrink-0" />
        <div className="flex min-w-0 flex-col gap-1">
          <h1 className="font-display text-lg leading-tight font-semibold break-words">
            {latest ? (
              latest.title
            ) : (
              <fbt desc="Home: disaster mode heading when previewed without a real alert">
                Disaster mode (preview)
              </fbt>
            )}
          </h1>
          {latest?.summary ? (
            <p className="line-clamp-3 text-sm break-words">{latest.summary}</p>
          ) : null}
          {preview && !latest ? (
            <p className="text-sm">
              <fbt desc="Home: disaster mode preview note">
                No alert is active. This is how the home page looks during an earthquake or tsunami
                warning.
              </fbt>
            </p>
          ) : null}
          <Link className="link text-sm font-medium" href="/news">
            <fbt desc="Home: disaster mode link to all alerts">See all alerts</fbt>
          </Link>
        </div>
      </div>
      <div className="grid grid-cols-3 gap-2 sm:gap-4">
        <OfflineLink className={cx(bigAction, 'bg-error text-error-content')} href="/anpi">
          <HeartHandshake aria-hidden className="size-7" />
          <fbt desc="Home: disaster mode action, report you are safe">Report safety</fbt>
        </OfflineLink>
        <OfflineLink className={cx(bigAction, 'bg-primary text-primary-content')} href="/pay">
          <HandCoins aria-hidden className="size-7" />
          <fbt desc="Home: disaster mode action, pay without a network">Pay offline</fbt>
        </OfflineLink>
        {/* Earthquake shelters can sit in a tsunami or flood zone: open the layer for the alert in force. */}
        <OfflineLink
          className={cx(bigAction, 'border border-base-300 bg-base-100')}
          href={`/map?hazard=${hazardForAlerts(alerts)}`}
        >
          <Map aria-hidden className="size-7" />
          <fbt desc="Home: disaster mode action, find nearby evacuation shelters">Shelters</fbt>
        </OfflineLink>
      </div>
      <OfflineReadiness />
    </div>
  );
};

const Campaigns = ({
  campaigns: ref,
  onChoose,
  pref,
  released,
}: {
  campaigns: ConnectionRef<'Campaign'>;
  onChoose: (pref: Prefecture | '') => void;
  pref: Prefecture | '';
  released: Props['released'];
}) => {
  const [campaigns, loadNext] = useLiveListView(CampaignConnectionView, ref);
  const [selecting, setSelecting] = useState(false);
  const [selected, setSelected] = useState<Array<string>>([]);
  const isSelected = new Set(selected);

  const cards = useViews(
    CampaignListMetaView,
    campaigns.map(({ node }) => node),
  );

  const ledgers = useViews(
    CardTotalsView,
    cards.flatMap((card) => (card.ledger ? [card.ledger] : [])),
  );

  const gifts = ledgers.reduce((sum, ledger) => sum + ledger.gifts, 0);
  const received = ledgers.reduce((sum, ledger) => sum + BigInt(ledger.receivedDrops), 0n);

  // A basket needs two relief boxes; a prefecture filter can take that away while choosing.
  const canBasket = cards.filter(({ kind }) => kind === 'RELIEF').length > 1;
  const choosing = selecting && canBasket;

  const toggle = (id: string) =>
    setSelected((current) =>
      current.includes(id) ? current.filter((other) => other !== id) : [...current, id],
    );

  return (
    <div className="flex scroll-mt-20 flex-col gap-4" id="boxes">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-2xl font-semibold">
          <fbt desc="Home: campaign list heading">Donation boxes</fbt>
        </h2>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <PrefectureSelect
            className="select min-w-0 flex-1 sm:w-56 sm:flex-none"
            empty={fbs('All prefectures', 'Home: prefecture filter option')}
            label={fbs('Prefecture', 'Home: prefecture filter label')}
            onChange={onChoose}
            value={pref}
          />
          {pref ? (
            <Link
              className={buttonClasses({ className: 'gap-2', variant: 'ghost' })}
              href={`/area/${pref}`}
            >
              <Map aria-hidden className="size-4" />
              <fbt desc="Home: link to the page about the chosen prefecture">Area page</fbt>
            </Link>
          ) : null}
          {canBasket ? (
            <button
              aria-pressed={selecting}
              className={buttonClasses({
                className: 'gap-2',
                variant: selecting ? 'soft' : 'outline',
              })}
              onClick={() => {
                setSelecting(!selecting);
                setSelected([]);
              }}
              type="button"
            >
              <ListChecks aria-hidden className="size-4" />
              <fbt desc="Home: toggle choosing several donation boxes to give to together">
                Give to several
              </fbt>
            </button>
          ) : null}
        </div>
      </div>
      <p className="max-w-3xl text-sm text-base-content/75">
        <fbt desc="Home: how donation boxes differ from the statutory relief page">
          Organizers run these boxes from their own wallets, and no one reviews a gift on its way.{' '}
          <fbt:param name="relief">
            <Link className="link link-primary" href="/relief">
              <fbt desc="Home: link from the donation box list to the relief aid page">
                Relief aid
              </fbt>
            </Link>
          </fbt:param>{' '}
          is separate: it checks each household with a credential and pays through escrows that
          return after a deadline.
        </fbt>
      </p>
      {/* Zeros read as "nobody gives here"; the totals appear once the ledger index has something. */}
      {gifts > 0 ? (
        <p className="text-sm text-base-content/70 tabular-nums">
          <fbt desc="Home: totals of the listed donation boxes">
            <fbt:param name="xrp">
              <span className="font-display text-lg font-semibold text-base-content">
                {formatXrp(received)}
              </span>
            </fbt:param>{' '}
            XRP from{' '}
            <fbt:plural count={gifts} many="gifts" showCount="yes">
              gift
            </fbt:plural>{' '}
            to the boxes below
          </fbt>
        </p>
      ) : null}
      {campaigns.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-box border border-dashed border-base-300 bg-base-200/30 px-4 py-8 text-center text-sm text-base-content/75">
          <p>
            {pref ? (
              <fbt desc="Home: no campaigns in the chosen prefecture">
                No donation boxes for this prefecture yet.
              </fbt>
            ) : (
              <fbt desc="Home: no campaigns">No donation boxes yet.</fbt>
            )}
          </p>
          <div className="flex flex-wrap justify-center gap-2">
            {pref ? (
              <button
                className={buttonClasses({ variant: 'outline' })}
                onClick={() => onChoose('')}
                type="button"
              >
                <fbt desc="Home: empty prefecture filter, show the boxes of every prefecture">
                  Show all prefectures
                </fbt>
              </button>
            ) : null}
            <Link className={buttonClasses({ className: 'gap-2', variant: 'ghost' })} href="/new">
              <CirclePlus aria-hidden className="size-4" />
              <fbt desc="Home: create campaign button">Open a donation box</fbt>
            </Link>
          </div>
        </div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 sm:gap-6 lg:grid-cols-3">
          {campaigns.map(({ node }, index) => {
            const { id, kind } = cards[index];
            const checked = isSelected.has(id);

            return (
              <div className="flex min-w-0 flex-col gap-2" key={node.id}>
                {/* /give takes relief boxes only: a disaster fund takes escrows, not plain payments. */}
                {choosing && kind === 'RELIEF' ? (
                  <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                    <CheckBox
                      checked={checked}
                      disabled={!checked && selected.length >= BATCH_MAX}
                      onChange={() => toggle(id)}
                    />
                    <fbt desc="Home: checkbox to add this donation box to a combined gift">
                      Add to the basket
                    </fbt>
                  </label>
                ) : null}
                <CampaignCard campaign={node} released={released} />
              </div>
            );
          })}
        </div>
      )}
      {loadNext ? (
        <button
          className={buttonClasses({ className: 'w-fit self-center', variant: 'outline' })}
          onClick={loadNext}
          type="button"
        >
          <fbt desc="Home: load more campaigns">Load more</fbt>
        </button>
      ) : null}
      {choosing ? (
        <div className="sticky bottom-[calc(4.5rem+env(safe-area-inset-bottom))] z-10 flex items-center justify-between gap-3 rounded-box border border-base-300 bg-base-100 p-3 shadow-lg lg:bottom-4">
          <span className="text-sm tabular-nums">
            <fbt desc="Home: number of donation boxes chosen for a combined gift">
              <fbt:param name="count">{selected.length}</fbt:param> /{' '}
              <fbt:param name="max">{BATCH_MAX}</fbt:param> chosen
            </fbt>
          </span>
          {selected.length > 0 ? (
            <Link className={buttonClasses({ size: 'sm' })} href={`/give?to=${selected.join(',')}`}>
              <fbt desc="Home: continue to give to the chosen donation boxes">Continue</fbt>
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
};

export default function HomePage({ released }: Props) {
  // A transition keeps the current list on screen while the filtered one loads.
  const [, startTransition] = useTransition();
  const [urlPref, setPref] = useQueryState('pref', prefParser.withOptions({ startTransition }));
  // The device's saved area filters the list; an IP guess never hides boxes from the home page.
  const saved = useSavedPrefecture();
  const pref = urlPref ?? saved ?? '';
  const disaster = useDisasterMode();

  const { campaigns } = useRequest(
    {
      campaigns: {
        args: pref ? { first: 24, prefecture: pref } : { first: 24 },
        list: CampaignConnectionView,
      },
    },
    { mode: 'stale-while-revalidate', timeout: 15_000 },
  );

  return (
    <Section className="py-4 lg:py-8" gap={24}>
      {disaster.active ? (
        <DisasterTop alerts={disaster.alerts} preview={disaster.preview} />
      ) : (
        <Hero />
      )}
      <Campaigns
        campaigns={campaigns}
        onChoose={(value) => {
          savePrefecture(value);
          void setPref(value || null);
        }}
        pref={pref}
        released={released}
      />
      {disaster.active ? null : <EkoinNote />}
      <AgentCard />
    </Section>
  );
}
