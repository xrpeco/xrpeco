import { fbs } from 'fbtee';
import type { Circle, LayerGroup, Map as LeafletMap } from 'leaflet';
// With the component, as in src/ui/ShelterMap.tsx: the precache plan must find the stylesheet in Vite's manifest.
import 'leaflet/dist/leaflet.css';
import { Flame, RotateCcw } from 'lucide-react';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { severityTier, type SeverityTier, TIER_THRESHOLDS, wardOf } from '../oracle.ts';
import type { DisasterZone } from '../types.ts';
import { ORACLE_SCENARIO, SCENARIO_EPICENTRE } from '../verify.ts';
import { TIER_COLORS } from './tierColors.ts';

// Layer 1's damage map: the scenario's wards as heat circles coloured by the recorded AI severity tier and sized by the
// ward score, the synthetic damage reports dropping in by the minute they were posted, and the M7.1 epicentre pulsing.
// It only shows the published attestation (the same one OracleCard's table shows); Verify still does the checking.

type Leaflet = typeof import('leaflet');

type Loaded = { L: Leaflet; layer: LayerGroup; map: LeafletMap };

/** A ward's recorded score, as the attestation lists it. */
type WardScore = { score: number; zone: string };

// Taito and Sumida are about 2 km apart: both labels on top would cover each other.
const LABEL_SIDE = new Map<string, 'bottom' | 'left' | 'right'>([
  ['edogawa-hirai', 'bottom'],
  ['sumida-kyojima', 'right'],
  ['taito-asakusa', 'left'],
]);

/** One expanding ring: its radius grows from `from` to `to` metres over `period` ms while it fades out. */
type Pulse = {
  circle: Circle;
  from: number;
  offset: number;
  opacity: number;
  period: number;
  to: number;
};

// Leaflet touches `window` on import, so it loads only in the browser. Outside the component: the React Compiler cannot
// compile a component that holds an `import()` (same as src/ui/ShelterMap.tsx).
const loadLeaflet = () => import('leaflet').then(({ default: L }) => L);

const prefersStill = () =>
  typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;

// "Sumida: Kyojima and Oshiage area" → "Sumida"; "墨田区 京島・押上エリア" → "墨田区".
const shortName = (name: string) => name.split(/[:：\s]/u)[0] || name;

// Score 0 → 450 m, score 100 → 1,350 m: big enough to read at the scenario's zoom, small enough that the five areas
// stay apart.
const wardRadius = (score: number | null) => 450 + 9 * (score ?? 0);

const REPORT_STEP_MS = 220;

const element = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  props: Partial<HTMLElementTagNameMap[K]>,
) => Object.assign(document.createElement(tag), props);

const tierText = (tier: SeverityTier) =>
  fbs(
    ['Tier ', fbs.param('tier', tier)],
    'Relief damage map: severity tier 0 to 3 from the ward score; param is the tier',
  );

// Built from DOM nodes, not an HTML string, like ShelterMap's popups.
const wardPopup = (zone: DisasterZone, score: number | null) => {
  const root = document.createElement('div');
  root.replaceChildren(
    element('strong', { textContent: zone.name }),
    element('div', {
      textContent:
        score === null
          ? fbs('No AI score recorded yet', 'Relief damage map: popup when the ward has no score')
          : `${fbs('Score', 'Relief damage map: popup label before the ward score')} ${score} · ${tierText(severityTier(score))}`,
    }),
    element('div', {
      textContent: `${fbs('Municipal tally', 'Relief damage map: popup label before the ward tally')} ${zone.tally.lost} / ${zone.tally.halfDestroyed} / ${zone.tally.uninhabitable}`,
    }),
  );

  return root;
};

const reportPopup = (report: (typeof ORACLE_SCENARIO.reports)[number]) => {
  const root = document.createElement('div');
  root.replaceChildren(
    element('strong', {
      textContent: fbs(
        ['+', fbs.param('minutes', report.minutesAfter), ' min'],
        'Relief damage map: when a synthetic report was posted, in minutes after the quake',
      ),
    }),
    element('div', { textContent: report.text }),
  );

  return root;
};

/** The household picked on the page, pinned in its ward with what the statutes and donors' rules pay it. */
export type MapHousehold = {
  grants: ReadonlyArray<{ rlusd: number; title: string }>;
  id: string;
  name: string;
  totalRlusd: number;
  zoneId: string;
};

const householdPopup = (household: MapHousehold) => {
  const root = document.createElement('div');
  root.replaceChildren(
    element('strong', { textContent: household.name }),
    element('div', {
      className: 'font-mono font-semibold',
      textContent: `${household.totalRlusd.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })} RLUSD`,
    }),
    ...household.grants.map(({ rlusd, title }) =>
      element('div', {
        className: 'text-xs',
        textContent: `${title}: ${rlusd.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })}`,
      }),
    ),
  );

  return root;
};

export default function DamageMap({
  household = null,
  wards,
  zones,
}: {
  household?: MapHousehold | null;
  /** The published attestation's wards; null while it loads or when none is recorded (every ward then shows grey). */
  wards: ReadonlyArray<WardScore> | null;
  zones: ReadonlyArray<DisasterZone>;
}) {
  const root = useRef<HTMLDivElement>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [replays, setReplays] = useState(0);

  useEffect(() => {
    let map: LeafletMap | null = null;
    let disposed = false;

    loadLeaflet().then(
      (L) => {
        if (disposed || !root.current) {
          return;
        }

        // No wheel zoom: on a demo page the wheel should scroll the page past the map, not zoom it.
        // zoomSnap 0.25: whole zoom levels leave the five wards either crowded together or the epicentre off the map.
        map = L.map(root.current, { scrollWheelZoom: false, zoomControl: false, zoomSnap: 0.25 });
        L.control
          .zoom({
            zoomInTitle: fbs('Zoom in', 'Relief damage map: zoom in button'),
            zoomOutTitle: fbs('Zoom out', 'Relief damage map: zoom out button'),
          })
          .addTo(map);
        L.tileLayer('https://cyberjapandata.gsi.go.jp/xyz/pale/{z}/{x}/{y}.png', {
          attribution: `${fbs('Source:', 'Relief damage map: attribution label before the map tile provider')} <a href="https://maps.gsi.go.jp/development/ichiran.html" target="_blank" rel="noopener noreferrer">${fbs('GSI Tiles (Geospatial Information Authority of Japan)', 'Relief damage map: name of the map tile provider in the attribution')}</a>`,
          crossOrigin: true,
          maxZoom: 18,
          minZoom: 9,
        })
          // A dim, grey base so the heat colours carry the picture. Per tile, not on the tile pane: a filter on the
          // pane drew the hairline gaps between scaled tiles (fractional zoom) as a light grid.
          .on('tileloadstart', ({ tile }) => {
            tile.style.filter = 'grayscale(1) brightness(0.55) contrast(1.15)';
          })
          .addTo(map);
        // The gaps between scaled tiles show the container: the same grey as the dimmed tiles.
        map.getContainer().style.setProperty('background', 'rgb(113 113 113)');
        setLoaded({ L, layer: L.layerGroup().addTo(map), map });
      },
      () => {
        if (!disposed) {
          setFailed(true);
        }
      },
    );

    return () => {
      disposed = true;
      map?.remove();
    };
  }, []);

  // Draws from the latest props; the effect below re-runs it only when a score changes or Replay is pressed, so a
  // re-render of the page (a household picked further down) does not restart the animation.
  const draw = useEffectEvent(({ L, layer, map }: Loaded) => {
    const still = prefersStill();
    const pulses: Array<Pulse> = [];
    const timers: Array<ReturnType<typeof setTimeout>> = [];
    const scoreOf = (id: string) => wards?.find((ward) => ward.zone === id)?.score ?? null;
    const colorOf = (id: string | null) => {
      const score = id === null ? null : scoreOf(id);

      return TIER_COLORS[score === null ? 0 : severityTier(score)];
    };

    const { latitude, longitude, magnitude } = SCENARIO_EPICENTRE;

    // Halos first, so the cores, labels and report dots sit on top.
    for (const zone of zones) {
      const score = scoreOf(zone.id);
      const color = colorOf(zone.id);
      const radius = wardRadius(score);

      L.circle([zone.lat, zone.lng], {
        fillColor: color,
        fillOpacity: 0.16,
        interactive: false,
        radius: radius * 1.7,
        stroke: false,
      }).addTo(layer);

      // The top tier breathes: a ring that keeps leaving the ward.
      if (score !== null && score >= TIER_THRESHOLDS[2]) {
        pulses.push({
          circle: L.circle([zone.lat, zone.lng], {
            color,
            fill: false,
            interactive: false,
            radius,
            weight: 3,
          }).addTo(layer),
          from: radius,
          offset: 0,
          opacity: 0.9,
          period: 1800,
          to: radius * 2.1,
        });
      }
    }

    for (const zone of zones) {
      const score = scoreOf(zone.id);
      const color = colorOf(zone.id);

      L.circle([zone.lat, zone.lng], {
        color,
        fillColor: color,
        fillOpacity: 0.5,
        radius: wardRadius(score),
        weight: 2,
      })
        // A DOM node, not a string: Leaflet would read a string as HTML.
        .bindTooltip(element('span', { textContent: `${shortName(zone.name)} ${score ?? '—'}` }), {
          className: 'font-semibold',
          direction: LABEL_SIDE.get(zone.id) ?? 'top',
          permanent: true,
        })
        .bindPopup(() => wardPopup(zone, score))
        .addTo(layer);
    }

    // The epicentre: three rings rippling out over the bay.
    for (const offset of [0, 900, 1800]) {
      pulses.push({
        circle: L.circle([latitude, longitude], {
          color: TIER_COLORS[3],
          fill: false,
          interactive: false,
          radius: 300,
          weight: 2,
        }).addTo(layer),
        from: 300,
        offset,
        opacity: 0.8,
        period: 2700,
        to: 7000,
      });
    }

    L.circleMarker([latitude, longitude], {
      color: TIER_COLORS[3],
      fillColor: '#ffffff',
      fillOpacity: 1,
      radius: 7,
      weight: 3,
    })
      .bindTooltip(
        element('span', {
          textContent: `${fbs('Epicentre', 'Relief damage map: label on the scenario quake epicentre')} · ${fbs('Northern Tokyo Bay', 'Relief damage map: area name of the scenario quake epicentre (JMA: 東京湾北部)')} M${magnitude.toFixed(1)}`,
        }),
        { direction: 'right', permanent: true },
      )
      .addTo(layer);

    // The picked household: a pin just south of its ward's centre, so it does not hide the ward's label.
    const home = household && zones.find((zone) => zone.id === household.zoneId);

    if (household && home) {
      L.marker([home.lat - 0.011, home.lng - 0.003], {
        icon: L.divIcon({
          className: '',
          html: element('div', {
            className:
              'flex size-7 items-center justify-center rounded-full border-2 border-white bg-primary text-xs font-bold text-primary-content shadow-lg',
            textContent: '¥',
          }),
          iconAnchor: [14, 14],
          iconSize: [28, 28],
        }),
        keyboard: true,
        title: household.name,
        zIndexOffset: 1000,
      })
        .bindTooltip(
          element('span', {
            textContent: `${household.totalRlusd.toLocaleString(undefined, { maximumFractionDigits: 2, minimumFractionDigits: 2 })} RLUSD`,
          }),
          {
            className: 'font-mono font-semibold',
            direction: 'left',
            offset: [-12, 0],
            // On hover only: always shown it covered the Taito or Edogawa label, the wards are that close.
            permanent: false,
          },
        )
        .bindPopup(() => householdPopup(household))
        .addTo(layer);
    }

    // Reports drop in by the minute they were posted, coloured like the ward they fall in (grey outside the five).
    const reports = [...ORACLE_SCENARIO.reports].sort((a, b) => a.minutesAfter - b.minutesAfter);

    for (const [index, report] of reports.entries()) {
      const add = () =>
        L.circleMarker([report.lat, report.lng], {
          color: '#ffffff',
          fillColor: colorOf(wardOf(report, zones)),
          fillOpacity: 0.95,
          radius: 5,
          weight: 1.5,
        })
          .bindPopup(() => reportPopup(report))
          .addTo(layer);

      if (still) {
        add();
      } else {
        timers.push(setTimeout(add, 600 + index * REPORT_STEP_MS));
      }
    }

    map.fitBounds(
      L.latLngBounds([
        ...zones.map(({ lat, lng }) => [lat, lng] as [number, number]),
        [latitude, longitude],
      ]),
      // More room above: the labels sit over the northern wards.
      { paddingBottomRight: [30, 30], paddingTopLeft: [30, 70] },
    );

    let frame = 0;

    const tick = (now: number) => {
      for (const pulse of pulses) {
        const t = ((now + pulse.offset) % pulse.period) / pulse.period;
        pulse.circle.setRadius(pulse.from + (pulse.to - pulse.from) * t);
        pulse.circle.setStyle({ opacity: pulse.opacity * (1 - t) });
      }

      frame = requestAnimationFrame(tick);
    };

    if (!still && pulses.length > 0) {
      frame = requestAnimationFrame(tick);
    }

    return () => {
      cancelAnimationFrame(frame);

      for (const timer of timers) {
        clearTimeout(timer);
      }

      layer.clearLayers();
    };
  });

  // A string, not the arrays: the page passes new arrays on every render.
  const scoreKey = zones
    .map(({ id }) => `${id}:${wards?.find((ward) => ward.zone === id)?.score ?? ''}`)
    .join('|');

  // The markers, timers and animation frame belong to this run; `draw` returns their cleanup.
  useEffect(() => {
    if (!loaded) {
      return;
    }

    return draw(loaded);
  }, [loaded, scoreKey, replays, household?.id, household?.totalRlusd]);

  if (failed) {
    return (
      <p className="alert alert-warning" role="alert">
        <fbt desc="Relief damage map: the map library could not be loaded">
          The damage map could not load. Check your connection and reload the page.
        </fbt>
      </p>
    );
  }

  const tiers: ReadonlyArray<SeverityTier> = [3, 2, 1, 0];

  return (
    <section aria-labelledby="damage-map-heading" className="flex flex-col gap-2" id="damage-map">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="flex items-center gap-2 font-display font-semibold" id="damage-map-heading">
          <Flame aria-hidden className="size-4 text-error" />
          <fbt desc="Relief damage map: heading">Damage map: AI severity per ward</fbt>
        </h3>
        <button
          className="btn btn-ghost btn-xs"
          onClick={() => setReplays((count) => count + 1)}
          type="button"
        >
          <RotateCcw aria-hidden className="size-3.5" />
          <fbt desc="Relief damage map: button that replays the reports dropping onto the map">
            Replay reports
          </fbt>
        </button>
      </div>
      <div
        aria-label={fbs(
          'Map of damaged wards',
          'Relief damage map: map region label for screen readers',
        )}
        className="z-0 h-[420px] w-full rounded-box bg-neutral"
        ref={root}
        role="region"
      />
      <ul
        aria-label={fbs('Legend', 'Relief damage map: legend label')}
        className="flex flex-wrap gap-2 text-xs"
      >
        {tiers.map((tier) => (
          <li className="badge gap-1.5 badge-outline" key={tier}>
            <span
              aria-hidden
              className="size-2.5 rounded-full"
              style={{ backgroundColor: TIER_COLORS[tier] }}
            />
            {tierText(tier)}
          </li>
        ))}
        <li className="badge gap-1.5 badge-outline">
          <span aria-hidden className="size-2.5 rounded-full border-2 border-error bg-white" />
          <fbt desc="Relief damage map: legend entry for the scenario epicentre">Epicentre</fbt>
        </li>
        <li className="badge gap-1.5 badge-outline">
          <span
            aria-hidden
            className="size-2 rounded-full border border-white bg-base-content/60"
          />
          <fbt desc="Relief damage map: legend entry for a synthetic damage report">
            Damage report
          </fbt>
        </li>
        {household ? (
          <li className="badge gap-1.5 badge-outline">
            <span
              aria-hidden
              className="flex size-4 items-center justify-center rounded-full bg-primary text-[0.6rem] font-bold text-primary-content"
            >
              ¥
            </span>
            <fbt desc="Relief damage map: legend entry for the pin of the household picked on the page; tapping it shows its grants">
              Household picked below (tap for its grants)
            </fbt>
          </li>
        ) : null}
      </ul>
      <p className="max-w-prose text-xs text-base-content/70">
        <fbt desc="Relief damage map: what the circles and dots mean and that the data is synthetic">
          Circle size and colour follow each ward’s recorded AI score and severity tier; dots are
          the synthetic damage reports the AI read, in the order they were posted. Scenario data,
          not a real quake.
        </fbt>
      </p>
    </section>
  );
}
