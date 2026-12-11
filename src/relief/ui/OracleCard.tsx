import { fbs } from 'fbtee';
import { Bot, CheckCircle2, CircleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { scaleLabel } from '../../disaster/quake.ts';
import { LedgerTime } from '../../ui/Ledger.tsx';
import {
  attestationView,
  fetchPublishedOracle,
  type PublishedOracle,
  severityTier,
  TIER_THRESHOLDS,
  wardScoreParts,
} from '../oracle.ts';
import { type DisasterZone, intensityLabel } from '../types.ts';
import { STACKED_TABLE, explorerTx } from './reliefView.ts';
import { TIER_COLORS } from './tierColors.ts';

const INTENSITIES: ReadonlyArray<string> = ['6強', '6弱', '5強', '5弱'];

const isIntensity = (label: string): label is DisasterZone['jmaIntensity'] =>
  INTENSITIES.includes(label);

const scaleText = (scale: number | null) => {
  const label = scale === null ? null : scaleLabel(scale);

  return label === null ? '—' : isIntensity(label) ? intensityLabel(label) : label;
};

const tallyText = ({
  halfDestroyed,
  lost,
  uninhabitable,
}: {
  halfDestroyed: number;
  lost: number;
  uninhabitable: number;
}) => `${lost} / ${halfDestroyed} / ${uninhabitable}`;

export type OracleRead = PublishedOracle | 'failed' | null;

/** GET /api/relief-oracle once for the page (this card and Verify share it); `reload` reads it again after a failure. */
export const usePublishedOracle = () => {
  const [oracle, setOracle] = useState<OracleRead>(null);
  const [reads, setReads] = useState(0);

  useEffect(() => {
    let stopped = false;

    fetchPublishedOracle().then(
      (next) => {
        if (!stopped) {
          setOracle(next);
        }
      },
      () => {
        if (!stopped) {
          setOracle('failed');
        }
      },
    );

    return () => {
      stopped = true;
    };
  }, [reads]);

  const reload = () => {
    setOracle(null);
    setReads((count) => count + 1);
  };

  return { oracle, reload };
};

type OracleView = NonNullable<ReturnType<typeof attestationView>>;

/** The kinds of data the brief's oracle fuses that the attestation names as unavailable, in the page language. */
const unavailableLabel = (source: string) => {
  switch (source) {
    case 'flood extent':
      return fbs('flood extent', 'Relief oracle: a data source it has none of');
    case 'land surface temperature':
      return fbs('land surface temperature', 'Relief oracle: a data source it has none of');
    case 'satellite imagery':
      return fbs('satellite imagery', 'Relief oracle: a data source it has none of');
    case 'weather':
      return fbs('weather', 'Relief oracle: a data source it has none of');
    default:
      return source;
  }
};

/** The tier a ward's score gives and the points each input added to it (src/relief/oracle.ts ward-score/1). */
function WardWhy({
  population,
  ward,
}: {
  population: number | undefined;
  ward: OracleView['wards'][number];
}) {
  const tier = severityTier(ward.score);
  const parts =
    population === undefined
      ? null
      : wardScoreParts(ward.scale, ward.ai, population, ward.residentReports);

  return (
    <>
      {tier === 0 ? (
        <fbt desc="Relief oracle table: the ward is not flagged because its score is under the tier 1 threshold; param is that threshold">
          Not flagged: score under <fbt:param name="threshold">{TIER_THRESHOLDS[0]}</fbt:param>.
        </fbt>
      ) : (
        <fbt desc="Relief oracle table: the ward is flagged because its score reached its tier's threshold; params are the score and the threshold">
          Flagged: score <fbt:param name="score">{ward.score}</fbt:param> ≥{' '}
          <fbt:param name="threshold">{TIER_THRESHOLDS[tier - 1]}</fbt:param>.
        </fbt>
      )}
      {parts === null ? null : (
        <>
          {' '}
          <fbt desc="Relief oracle table: the points each input added to the ward's score; params are rounded points">
            Intensity +<fbt:param name="intensity">{Math.round(parts.intensity)}</fbt:param>, AI
            damage count +<fbt:param name="damage">{Math.round(parts.damage)}</fbt:param>, resident
            reports +<fbt:param name="residents">{Math.round(parts.resident)}</fbt:param>.
          </fbt>
        </>
      )}
    </>
  );
}

/**
 * A ward's score as a 0–100 bar split into what each input added (ward-score/1), with ticks at the tier thresholds, so
 * the table reads at a glance which wards crossed which line and why. The number stays beside it.
 */
function ScoreBar({
  population,
  ward,
}: {
  population: number | undefined;
  ward: OracleView['wards'][number];
}) {
  const parts =
    population === undefined
      ? null
      : wardScoreParts(ward.scale, ward.ai, population, ward.residentReports);
  const color = TIER_COLORS[severityTier(ward.score)];

  return (
    <span className="inline-flex min-w-36 items-center justify-end gap-2">
      <span
        aria-hidden
        className="relative flex h-2.5 w-28 overflow-hidden rounded-full bg-base-300"
      >
        {parts === null ? (
          <span className="h-full" style={{ backgroundColor: color, width: `${ward.score}%` }} />
        ) : (
          <>
            <span className="h-full bg-info" style={{ width: `${parts.intensity}%` }} />
            <span
              className="h-full"
              style={{ backgroundColor: color, width: `${parts.damage}%` }}
            />
            <span className="h-full bg-accent" style={{ width: `${parts.resident}%` }} />
          </>
        )}
        {TIER_THRESHOLDS.map((threshold) => (
          <span
            className="absolute inset-y-0 w-px bg-base-content/50"
            key={threshold}
            style={{ left: `${threshold}%` }}
          />
        ))}
      </span>
      <span className="w-6 text-right font-semibold">{ward.score}</span>
    </span>
  );
}

function OracleWardTable({
  wards,
  zones,
}: {
  wards: OracleView['wards'];
  zones: ReadonlyArray<DisasterZone>;
}) {
  // Each is the column header on a wide screen and the cell's own label on a phone (STACKED_TABLE).
  const column = {
    ai: fbs(
      'AI count',
      'Relief oracle table header: homes the AI counted, destroyed / half-destroyed / uninhabitable',
    ),
    grounds: fbs(
      'Statute grounds',
      'Relief oracle table header: whether the AI count gives the same statute grounds as the tally',
    ),
    intensity: fbs(
      'Intensity',
      'Relief oracle table header: seismic intensity from the quake record',
    ),
    score: fbs('Score', 'Relief oracle table header: fused damage score from 0 to 100'),
    tally: fbs(
      'Municipal tally',
      "Relief oracle table header: the municipality's own count of damaged homes",
    ),
    tier: fbs(
      'Tier',
      'Relief oracle table header: severity tier 0 to 3 from the score; 1 or more means the AI flagged the ward',
    ),
    why: fbs(
      'Why',
      'Relief oracle table header: why the ward has its tier: the threshold its score reached and the points each input added',
    ),
  };

  return (
    <div
      role="region"
      tabIndex={0}
      aria-label={fbs(
        'Scrollable area',
        'Scroll region label: a wide table or row that scrolls sideways',
      )}
      className="overflow-x-auto rounded-box border border-base-300 bg-base-100"
    >
      <table className={`table table-sm ${STACKED_TABLE}`}>
        <thead>
          <tr className="bg-base-200/70">
            <th className="min-w-40">
              <fbt desc="Relief oracle table header: ward">Ward</fbt>
            </th>
            <th className="whitespace-nowrap">{column.intensity}</th>
            <th className="text-right whitespace-nowrap">{column.ai}</th>
            <th className="text-right whitespace-nowrap">{column.tally}</th>
            <th className="text-right whitespace-nowrap">{column.score}</th>
            <th className="text-right whitespace-nowrap">{column.tier}</th>
            <th className="min-w-56">{column.why}</th>
            <th className="whitespace-nowrap">{column.grounds}</th>
          </tr>
        </thead>
        <tbody>
          {wards.map((ward) => {
            const zone = zones.find((item) => item.id === ward.zone);
            const tier = severityTier(ward.score);

            return (
              <tr key={ward.zone}>
                <td className="min-w-40 text-xs font-medium">{zone?.name ?? ward.zone}</td>
                <td className="text-xs whitespace-nowrap" data-label={column.intensity}>
                  {scaleText(ward.scale)}
                </td>
                <td
                  className="text-right font-mono text-xs whitespace-nowrap tabular-nums"
                  data-label={column.ai}
                >
                  {tallyText(ward.ai)}
                </td>
                <td
                  className="text-right font-mono text-xs whitespace-nowrap tabular-nums"
                  data-label={column.tally}
                >
                  {tallyText(ward.tally)}
                </td>
                <td className="text-right font-mono text-xs tabular-nums" data-label={column.score}>
                  <ScoreBar population={zone?.population} ward={ward} />
                </td>
                <td className="text-right" data-label={column.tier}>
                  <span
                    className="badge border-0 badge-sm font-semibold text-black"
                    style={{ backgroundColor: TIER_COLORS[tier] }}
                  >
                    {tier}
                  </span>
                </td>
                <td className="min-w-56 text-xs" data-label={column.why}>
                  <WardWhy population={zone?.population} ward={ward} />
                </td>
                <td className="text-xs whitespace-nowrap" data-label={column.grounds}>
                  {ward.agree ? (
                    <span className="flex items-center gap-1.5 text-success">
                      <CheckCircle2 aria-hidden className="size-3.5" />
                      <fbt desc="Relief oracle table: the AI count gives the same statute grounds as the tally">
                        Same
                      </fbt>
                    </span>
                  ) : (
                    <span className="flex items-center gap-1.5 text-error">
                      <CircleAlert aria-hidden className="size-3.5" />
                      <fbt desc="Relief oracle table: the AI count gives other statute grounds than the tally">
                        Different
                      </fbt>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function OracleRecordLine({ sha256, view }: { sha256: string | null; view: OracleView }) {
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-xs text-base-content/70">
      <span>{view.model}</span>
      <span>
        {view.promptVersion} · {view.formulaVersion}
      </span>
      <span>
        <fbt desc="Relief Layer 1 oracle: when the AI assessment was recorded; param is the date and time">
          recorded{' '}
          <fbt:param name="date">
            <LedgerTime ms={Date.parse(view.createdAt)} />
          </fbt:param>
        </fbt>
      </span>
      <span title={sha256 ?? undefined}>SHA-256 {sha256?.slice(0, 16)}…</span>
    </p>
  );
}

/** Why there is no assessment to show: still loading, unreadable, not made yet, or no AI model on this deployment. */
function OracleStatus({ published }: { published: OracleRead }) {
  if (published === null) {
    return (
      <p className="text-xs text-base-content/70">
        <fbt desc="Relief Layer 1 oracle: the published AI assessment is still loading">
          Reading the AI assessment…
        </fbt>
      </p>
    );
  }

  return (
    <div className="alert alert-soft text-xs alert-warning" role="status">
      <CircleAlert aria-hidden className="size-4 shrink-0" />
      <span>
        {published === 'failed' ? (
          <fbt desc="Relief Layer 1 oracle: the AI assessment could not be read">
            The AI assessment could not be read.
          </fbt>
        ) : published.aiBinding ? (
          <fbt desc="Relief Layer 1 oracle: the AI assessment has not been made yet for this event">
            No AI assessment is recorded for this event yet; it is made once per event.
          </fbt>
        ) : (
          <fbt desc="Relief Layer 1 oracle: this deployment has no AI model to ask">
            AI assessment unavailable: this deployment has no AI model to ask.
          </fbt>
        )}{' '}
        <fbt desc="Relief Layer 1 oracle: without the AI the statute and the municipal tally decide alone">
          Coverage above comes from the statute and the municipal tally alone.
        </fbt>
      </span>
    </div>
  );
}

/**
 * Layer 1's damage oracle (src/relief/oracle.ts): what the AI counted per ward beside the municipal tally, the fused
 * score, and where the attestation and its ledger anchor are. It shows; Verify on each grant checks.
 */
export default function OracleCard({
  published,
  zones,
}: {
  published: OracleRead;
  zones: ReadonlyArray<DisasterZone>;
}) {
  const view =
    published !== null && published !== 'failed' && published.attestation !== null
      ? attestationView(published.attestation)
      : null;

  return (
    <section aria-labelledby="oracle-heading" className="flex flex-col gap-2" id="oracle">
      <h3 className="flex items-center gap-2 font-display font-semibold" id="oracle-heading">
        <Bot aria-hidden className="size-4 text-primary" />
        <fbt desc="Relief Layer 1: heading of the AI damage oracle, which cross-checks each ward's count of damaged homes and gives each ward a severity tier">
          AI damage oracle: each ward’s recorded score and severity tier
        </fbt>
      </h3>
      <p className="max-w-prose text-xs text-base-content/80">
        <fbt desc="Relief Layer 1 oracle: what the AI does, what its tier sizes, and what still decides coverage">
          An AI model read synthetic geolocated damage reports, written as residents and volunteers
          would, and counted the damaged homes in each report. This app adds the counts up per ward,
          runs the same statute rules on them and scores each ward. Coverage and the statutory
          amounts still follow the municipal tally; the ward’s severity tier sizes only the
          international relief fund’s grant, capped.
        </fbt>
      </p>
      {view === null || published === null || published === 'failed' ? (
        <OracleStatus published={published} />
      ) : (
        <>
          <p className="max-w-prose text-xs text-base-content/70">
            <fbt desc="Relief Layer 1 oracle: the inputs the AI assessment fused">
              Inputs: quake feed record{' '}
              <fbt:param name="record">
                <span className="font-mono">{view.quake.record.id}</span>
              </fbt:param>{' '}
              (intensity per ward),{' '}
              <fbt:param name="reports">{view.input.reports.length}</fbt:param> synthetic reports in
              Japanese and English with repeats and noise, and resident reports (ECO_JUMIN).
            </fbt>
          </p>
          <OracleWardTable wards={view.wards} zones={zones} />
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-base-content/70">
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-4 rounded-sm bg-info" />
              <fbt desc="Relief oracle score bar legend: the part of the score from seismic intensity">
                Intensity
              </fbt>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span
                aria-hidden
                className="h-2 w-4 rounded-sm"
                style={{
                  background: `linear-gradient(90deg, ${TIER_COLORS[1]}, ${TIER_COLORS[3]})`,
                }}
              />
              <fbt desc="Relief oracle score bar legend: the part of the score from the AI damage count, coloured by tier">
                AI damage count (tier colour)
              </fbt>
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span aria-hidden className="h-2 w-4 rounded-sm bg-accent" />
              <fbt desc="Relief oracle score bar legend: the part of the score from resident reports">
                Resident reports
              </fbt>
            </span>
            <span>
              <fbt desc="Relief oracle score bar legend: the tick marks on each bar are the tier thresholds">
                Ticks: tier lines at 25, 50 and 75
              </fbt>
            </span>
          </p>
          <p className="max-w-prose text-xs text-base-content/70">
            <fbt desc="Relief Layer 1 oracle: the kinds of data the attestation names as unavailable, which no ward's score or tier uses; param is the list">
              Not used for any ward, for want of a source:{' '}
              <fbt:param name="sources">
                {view.unavailable.map(unavailableLabel).join(', ')}
              </fbt:param>
              .
            </fbt>
          </p>
          <p className="max-w-prose text-xs text-base-content/70">
            <fbt desc="Relief Layer 1 oracle: how the counts are shown, how the score is made, the tier thresholds and what the tier sizes">
              Counts are lost / half-destroyed / uninhabitable homes. Score (0–100) = 25 × intensity
              + 60 × damage + 15 × resident reports, each first scaled to 0–1: intensity as (P2P
              scale − 40) ÷ 30 (5 Lower ≈ 0.17, 7 = 1), damage as the AI count’s lost-home
              equivalent ÷ the ward’s statutory threshold, resident reports ÷ 10, each capped at 1.
              Tier 1 from a score of 25, 2 from 50, 3 from 75; a ward at tier 1 or above is flagged.
              The tier sizes only the international relief fund’s grant: 100%, 125%, 150% or 200% of
              its flat amount at tiers 0 to 3, at most 500,000 yen per household. Coverage and the
              statutory amounts never use it.
            </fbt>
          </p>
          <OracleRecordLine sha256={published.sha256} view={view} />
          <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            <a className="link" href="/api/relief-oracle" rel="noopener" target="_blank">
              <fbt desc="Relief Layer 1 oracle: link to the AI assessment's published record">
                Attestation (JSON)
              </fbt>
            </a>
            {published.anchor ? (
              <a
                className="link"
                href={explorerTx(published.anchor)}
                rel="noopener noreferrer"
                target="_blank"
              >
                <fbt desc="Relief Layer 1 oracle: link to a grant escrow whose memo carries the attestation's hash (the first one recorded, which may not be the first on the ledger)">
                  Ledger anchor (a grant that carries its hash)
                </fbt>
              </a>
            ) : (
              <span className="text-base-content/70">
                <fbt desc="Relief Layer 1 oracle: no grant on the ledger carries the attestation's hash yet; aftershock top-up grants never carry it">
                  Not on the ledger yet: the next new grant’s memo will carry its hash (aftershock
                  top-ups do not).
                </fbt>
              </span>
            )}
            {published.ipfs ? (
              <a
                className="link"
                href={published.ipfs.replace('ipfs://', 'https://ipfs.io/ipfs/')}
                rel="noopener noreferrer"
                target="_blank"
              >
                <fbt desc="Relief Layer 1 oracle: link to a copy of the attestation on IPFS">
                  IPFS copy
                </fbt>
              </a>
            ) : null}
          </p>
        </>
      )}
    </section>
  );
}
