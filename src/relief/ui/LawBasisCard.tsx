import { fbs } from 'fbtee';
import { CheckCircle2, CircleMinus, Scale } from 'lucide-react';
import type { ReactNode } from 'react';
import cx from '../../lib/cx.tsx';
import Card from '../../ui/Card.tsx';
import {
  lostHomesEquivalent,
  lostHomesThreshold,
  prefectureThreshold,
  reliefActGround,
  supportActGround,
  wideAreaThreshold,
  type Prefecture,
} from '../law.ts';
import { attestationView } from '../oracle.ts';
import { type DisasterZone, intensityLabel } from '../types.ts';
import DamageMap from './DamageMap.tsx';
import OracleCard, { type OracleRead } from './OracleCard.tsx';
import { STACKED_TABLE } from './reliefView.ts';

const reliefActText = (zone: DisasterZone, prefecture: Prefecture) => {
  const ground = reliefActGround(zone, prefecture);

  return ground === 1
    ? fbs(
        [
          'Item 1: this ward alone reaches ',
          fbs.param('threshold', lostHomesThreshold(zone.population).toLocaleString()),
        ],
        'Relief statute table: Disaster Relief Act order Article 1(1)(i) met; param is the ward threshold from Appended Table 1',
      )
    : ground === 2
      ? fbs(
          [
            'Item 2: Tokyo reaches ',
            fbs.param('wide', prefectureThreshold(prefecture.population).toLocaleString()),
            ' and this ward ',
            fbs.param('threshold', wideAreaThreshold(zone.population).toLocaleString()),
          ],
          'Relief statute table: Disaster Relief Act order Article 1(1)(ii) met; params are the thresholds from Appended Tables 2 and 3',
        )
      : fbs(
          'Not met',
          'Relief statute table: the Disaster Relief Act order is not met for the ward',
        );
};

const supportActText = (zone: DisasterZone, prefecture: Prefecture) =>
  ({
    1: () =>
      fbs(
        'Item 1: the Disaster Relief Act applies',
        'Relief statute table: Support Act order Article 1(i), the ward meets the Disaster Relief Act order',
      ),
    2: () =>
      fbs(
        'Item 2: 10 or more homes destroyed in the ward',
        'Relief statute table: Support Act order Article 1(ii)',
      ),
    3: () =>
      fbs(
        'Item 3: 100 or more homes destroyed in Tokyo',
        'Relief statute table: Support Act order Article 1(iii)',
      ),
    none: () => fbs('Not covered', 'Relief statute table: the Support Act does not cover the ward'),
  })[supportActGround(zone, prefecture) ?? 'none']();

// An icon next to the words, so "met" and "not met" differ by more than the text's colour.
function GroundCell({ children, met }: { children: ReactNode; met: boolean }) {
  const Icon = met ? CheckCircle2 : CircleMinus;

  return (
    <span className="flex items-start gap-1.5">
      <Icon
        aria-hidden
        className={cx('mt-0.5 size-3.5 shrink-0', met ? 'text-success' : 'text-base-content/40')}
      />
      <span className={met ? undefined : 'text-base-content/70'}>{children}</span>
    </span>
  );
}

/**
 * Layer 1 of /relief: which statute covers each ward, read from its count of damaged homes (src/relief/law.ts), with
 * the resident reports shown beside it and kept out of every payout.
 */
export default function LawBasisCard({
  eventCode,
  oracle,
  prefecture,
  reports,
  selectedZoneId,
  zones,
}: {
  eventCode: string;
  /** GET /api/relief-oracle, read once by the page and shared with Verify. */
  oracle: OracleRead;
  /** The prefecture the wards are in, as 別表第二 and 支援法施行令 第1条第3号 count it. */
  prefecture: Prefecture;
  reports: Record<string, number> | null;
  selectedZoneId: string;
  zones: ReadonlyArray<DisasterZone>;
}) {
  const wideEquivalent = Math.floor(
    prefecture.municipalities.reduce((sum, item) => sum + lostHomesEquivalent(item.tally), 0),
  );
  const wideDestroyed = prefecture.municipalities.reduce((sum, item) => sum + item.tally.lost, 0);
  // The same published attestation OracleCard shows below; the map only colours the wards by it.
  const scored =
    oracle !== null && oracle !== 'failed' && oracle.attestation !== null
      ? (attestationView(oracle.attestation)?.wards ?? null)
      : null;
  // Each is the column header on a wide screen and the cell's own label on a phone (STACKED_TABLE).
  const column = {
    homes: fbs(
      'Lost / half / uninhabitable → equivalent',
      'Relief statute table header: damaged homes, destroyed / half-destroyed / uninhabitable and their lost-home equivalent',
    ),
    reliefAct: fbs(
      'Disaster Relief Act',
      'Relief statute table header: Disaster Relief Act order ground',
    ),
    reports: fbs(
      'Resident reports',
      'Relief statute table header: report count from residents, informational',
    ),
    supportAct: fbs('Support Act', 'Relief statute table header: Support Act order ground'),
  };

  return (
    <Card id="eligibility">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex min-w-0 items-center gap-2 font-display text-lg font-semibold">
          <Scale aria-hidden className="size-5 text-primary" />
          <fbt desc="Relief card heading: which statute covers each ward">
            Layer 1 · Verified eligibility: which statute covers each ward
          </fbt>
        </h2>
        <span className="badge badge-outline font-mono badge-sm whitespace-nowrap">
          {eventCode}
        </span>
      </div>
      <p className="max-w-prose text-sm text-base-content/80">
        <fbt desc="Relief statute card: what decides coverage and where the numbers come from">
          The Cabinet Orders of the Disaster Relief Act and of the Act on Support for Livelihood
          Recovery of Disaster Victims (Article 1 of each) decide from each ward’s count of damaged
          homes. Two half-destroyed homes, or three that cannot be lived in for now, count as one
          lost home. Populations are from the 2020 census; the counts are synthetic data a ward
          would report after this scenario’s quake.
        </fbt>
      </p>
      {/* A map, not a table: the statute table below stays the page's first table (tools/demo/record.ts films it). */}
      <DamageMap wards={scored} zones={zones} />
      <div
        role="region"
        tabIndex={0}
        aria-label={fbs(
          'Scrollable area',
          'Scroll region label: a wide table or row that scrolls sideways',
        )}
        className="overflow-x-auto rounded-box border border-base-300 bg-base-100"
      >
        <table className={cx('table table-sm', STACKED_TABLE)}>
          <thead>
            <tr className="bg-base-200/70">
              <th className="min-w-48">
                <fbt desc="Relief statute table header: ward and intensity">Ward</fbt>
              </th>
              <th className="text-right whitespace-nowrap">{column.homes}</th>
              <th className="min-w-40">{column.reliefAct}</th>
              <th className="min-w-40">{column.supportAct}</th>
              <th className="text-right whitespace-nowrap">{column.reports}</th>
            </tr>
          </thead>
          <tbody>
            {zones.map((zone) => (
              <tr
                className={cx(
                  'transition-colors hover:bg-base-200/50',
                  zone.id === selectedZoneId && 'bg-primary/5',
                )}
                key={zone.id}
              >
                <td className="min-w-48">
                  <div className="font-medium">{zone.name}</div>
                  <div className="font-mono text-[11px] whitespace-nowrap text-base-content/60">
                    {zone.code} ·{' '}
                    <fbt desc="Relief statute table: ward population; param is the census figure">
                      pop.{' '}
                      <fbt:param name="population">{zone.population.toLocaleString()}</fbt:param>
                    </fbt>{' '}
                    · {intensityLabel(zone.jmaIntensity)}
                  </div>
                </td>
                <td
                  className="text-right font-mono text-xs whitespace-nowrap tabular-nums"
                  data-label={column.homes}
                >
                  {zone.tally.lost} / {zone.tally.halfDestroyed} / {zone.tally.uninhabitable} →{' '}
                  {Math.floor(lostHomesEquivalent(zone.tally))}
                </td>
                <td className="min-w-40 text-xs" data-label={column.reliefAct}>
                  <GroundCell met={reliefActGround(zone, prefecture) !== null}>
                    {reliefActText(zone, prefecture)}
                  </GroundCell>
                </td>
                <td className="min-w-40 text-xs" data-label={column.supportAct}>
                  <GroundCell met={supportActGround(zone, prefecture) !== null}>
                    {supportActText(zone, prefecture)}
                  </GroundCell>
                </td>
                <td
                  className="text-right font-mono text-xs tabular-nums"
                  data-label={column.reports}
                >
                  {reports?.[zone.id] ?? '—'}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="max-w-prose font-mono text-[11px] text-base-content/70">
        <fbt desc="Relief statute card: Tokyo-wide totals the prefecture-level grounds use; params are counts and the Appended Table 2 threshold">
          Tokyo: <fbt:param name="equivalent">{wideEquivalent.toLocaleString()}</fbt:param>{' '}
          lost-home equivalents and{' '}
          <fbt:param name="destroyed">{wideDestroyed.toLocaleString()}</fbt:param> homes destroyed.
          Item 2 needs{' '}
          <fbt:param name="wide">
            {prefectureThreshold(prefecture.population).toLocaleString()}
          </fbt:param>{' '}
          across the prefecture.
        </fbt>
      </p>
      <p className="max-w-prose text-xs text-base-content/70">
        <fbt desc="Relief statute card: reports and intensity never decide coverage or statutory amounts; they reach only the AI ward score, whose tier sizes the international grant">
          Resident reports never decide coverage or a statutory amount: only geolocated board posts
          of the last 30 days from accounts holding an accepted residence credential (ECO_JUMIN) for
          that ward count, one per account. A resident who reports being safe may still have lost
          their home; what each household receives by statute follows its disaster certificate. The
          JMA intensity beside each ward and the resident reports enter only the AI ward score,
          whose severity tier sizes the international relief fund’s grant, capped.
        </fbt>
      </p>
      <p className="max-w-prose text-xs text-base-content/70">
        <fbt desc="Relief statute card: grounds this app does not compute">
          Not computed here: Items 3 and 4 of the Disaster Relief Act order, which the prefecture
          decides, and Items 4 to 6 of the Support Act order, which need neighbouring
          municipalities.
        </fbt>
      </p>
      {/* After the statute table, which stays the page's first table (tools/demo/record.ts films it by that). */}
      <div className="border-t border-base-300 pt-4">
        <OracleCard published={oracle} zones={zones} />
      </div>
    </Card>
  );
}
