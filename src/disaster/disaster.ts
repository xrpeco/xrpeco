import * as v from 'valibot';
import { lenientArray } from '../lib/lenientArray.ts';
import { PREFECTURES, prefectureOfJis, type Prefecture } from '../lib/prefectures.ts';
import { scaleLabel } from './quake.ts';

export const P2P_URL = 'https://api.p2pquake.net/v2/history?codes=551&codes=552&codes=556&limit=30';
export const JMA_AREA_URL = 'https://www.jma.go.jp/bosai/common/const/area.json';

export const jmaWarningUrl = (office: string) =>
  `https://www.jma.go.jp/bosai/warning/data/r8/${office}.json`;

type GeoHint = { lat: number | null; lng: number | null; prefecture: Prefecture | null };

export const intensityLabel = (scale: number): string =>
  scale === -1 ? '不明' : scale === 46 ? '5弱以上（推定）' : scaleLabel(scale);

// ~0.1° ≈ 10 km: enough to centre a map, too coarse to locate a person.
const coarse = (value: string | undefined) => {
  const number = value ? Number(value) : Number.NaN;

  return Number.isFinite(number) ? Math.round(number * 10) / 10 : null;
};

export const geoHint = (geo: {
  countryCode?: string;
  latitude?: string;
  longitude?: string;
  regionCode?: string;
}): GeoHint => ({
  lat: coarse(geo.latitude),
  lng: coarse(geo.longitude),
  prefecture: geo.countryCode === 'JP' ? prefectureOfJis(geo.regionCode) : null,
});

// Hokkaido, Kagoshima and Okinawa have several forecast offices; the capital's office stands in.
const SPLIT_OFFICES: Partial<Record<Prefecture, string>> = {
  北海道: '016000',
  沖縄県: '471000',
  鹿児島県: '460100',
};

export const jmaOffice = (prefecture: Prefecture): string =>
  SPLIT_OFFICES[prefecture] ??
  `${String(PREFECTURES.indexOf(prefecture) + 1).padStart(2, '0')}0000`;

// From the JMA warning page script (r8). Level 20 advisory, 30 warning, 40 danger, 50 emergency.
const WARNING_KINDS = new Map<string, readonly [string, number]>([
  ['02', ['暴風雪警報', 30]],
  ['03', ['大雨警報', 30]],
  ['05', ['暴風警報', 30]],
  ['06', ['大雪警報', 30]],
  ['07', ['波浪警報', 30]],
  ['08', ['高潮警報', 30]],
  ['09', ['土砂災害警報', 30]],
  ['10', ['大雨注意報', 20]],
  ['12', ['大雪注意報', 20]],
  ['13', ['風雪注意報', 20]],
  ['14', ['雷注意報', 20]],
  ['15', ['強風注意報', 20]],
  ['16', ['波浪注意報', 20]],
  ['17', ['融雪注意報', 20]],
  ['19', ['高潮注意報', 20]],
  ['20', ['濃霧注意報', 20]],
  ['21', ['乾燥注意報', 20]],
  ['22', ['なだれ注意報', 20]],
  ['23', ['低温注意報', 20]],
  ['24', ['霜注意報', 20]],
  ['25', ['着氷注意報', 20]],
  ['26', ['着雪注意報', 20]],
  ['29', ['土砂災害注意報', 20]],
  ['32', ['暴風雪特別警報', 50]],
  ['33', ['大雨特別警報', 50]],
  ['35', ['暴風特別警報', 50]],
  ['36', ['大雪特別警報', 50]],
  ['37', ['波浪特別警報', 50]],
  ['38', ['高潮特別警報', 50]],
  ['39', ['土砂災害特別警報', 50]],
  ['43', ['大雨危険警報', 40]],
  ['48', ['高潮危険警報', 40]],
  ['49', ['土砂災害危険警報', 40]],
]);

// One row per warning kind, listing its areas: far shorter on a phone than one row per area.
// `fresh` marks a kind newly issued (`発表`) in at least one area.
export type Warning = { areas: Array<string>; fresh: boolean; level: number; name: string };

export type WarningReport = {
  headlines: Array<string>;
  reportedAt: string | null;
  warnings: Array<Warning>;
};

const warningArea = v.object({
  areaCode: v.string(),
  kinds: lenientArray(v.object({ code: v.string(), status: v.string() })),
});

export const warningDocuments = lenientArray(
  v.object({
    headlineText: v.optional(v.string(), ''),
    reportDatetime: v.string(),
    warning: v.object({ class10Items: lenientArray(warningArea) }),
  }),
);

export const warningReport = (
  documents: v.InferOutput<typeof warningDocuments>,
  areaNames: ReadonlyMap<string, string>,
): WarningReport => {
  const found: Array<{
    area: string;
    areaCode: string;
    level: number;
    name: string;
    status: string;
  }> = [];

  const headlines = new Set<string>();
  let reportedAt: string | null = null;

  for (const document of documents) {
    const before = found.length;

    for (const { areaCode, kinds } of document.warning.class10Items) {
      for (const { code, status } of kinds) {
        if (status === '解除') {
          continue;
        }

        const [name, level] = WARNING_KINDS.get(code) ?? [`code ${code}`, 20];
        found.push({ area: areaNames.get(areaCode) ?? areaCode, areaCode, level, name, status });
      }
    }

    if (found.length > before && document.headlineText) {
      headlines.add(document.headlineText);
    }

    if (!reportedAt || document.reportDatetime > reportedAt) {
      reportedAt = document.reportDatetime;
    }
  }

  const groups = new Map<string, Warning>();

  for (const { area, level, name, status } of found.toSorted(
    (a, b) => b.level - a.level || a.areaCode.localeCompare(b.areaCode),
  )) {
    const group = groups.get(name) ?? { areas: [], fresh: false, level, name };
    group.areas.push(area);
    group.fresh ||= status === '発表';
    groups.set(name, group);
  }

  return { headlines: [...headlines], reportedAt, warnings: [...groups.values()] };
};

const areaTable = v.object({
  class10s: v.record(v.string(), v.object({ name: v.string() })),
});

// JMA class10 area code -> name; an unreadable table only costs the names, not the warnings.
export const areaNames = v.pipe(
  v.unknown(),
  v.transform((input) => {
    const parsed = v.safeParse(areaTable, input);

    return new Map(
      parsed.success
        ? Object.entries(parsed.output.class10s).map(([code, { name }]) => [code, name])
        : [],
    );
  }),
);

export type Quake = {
  depth: number | null;
  hypocenter: string | null;
  lat: number | null;
  lng: number | null;
  magnitude: number | null;
  maxScale: number;
  prefectures: Array<string>;
  time: string;
  // P2P `domesticTsunami`: None | Unknown | Checking | NonEffective | Watch | Warning
  tsunami: string;
};

type TsunamiArea = {
  firstHeight: string | null;
  grade: string;
  immediate: boolean;
  maxHeight: string | null;
  name: string;
};

export type Tsunami = { areas: Array<TsunamiArea>; cancelled: boolean; time: string };

export type Eew = {
  cancelled: boolean;
  hypocenter: string | null;
  magnitude: number | null;
  prefectures: Array<string>;
  time: string;
};

export type P2pReport = { eews: Array<Eew>; quakes: Array<Quake>; tsunamis: Array<Tsunami> };

const hypocenter = v.optional(
  v.partial(
    v.object({
      depth: v.number(),
      latitude: v.number(),
      longitude: v.number(),
      magnitude: v.number(),
      name: v.string(),
    }),
  ),
  {},
);

const quakeEvent = v.object({
  code: v.literal(551),
  earthquake: v.object({
    domesticTsunami: v.optional(v.string(), 'Unknown'),
    hypocenter,
    maxScale: v.optional(v.number(), -1),
    time: v.string(),
  }),
  points: v.optional(lenientArray(v.object({ pref: v.string() })), []),
});

const tsunamiArea = v.object({
  firstHeight: v.optional(
    v.partial(v.object({ arrivalTime: v.string(), condition: v.string() })),
    {},
  ),
  grade: v.string(),
  immediate: v.optional(v.boolean(), false),
  maxHeight: v.optional(v.partial(v.object({ description: v.string() })), {}),
  name: v.string(),
});

const tsunamiEvent = v.object({
  areas: lenientArray(tsunamiArea),
  cancelled: v.optional(v.boolean(), false),
  code: v.literal(552),
  issue: v.object({ time: v.string() }),
});

const eewEvent = v.object({
  areas: lenientArray(v.object({ pref: v.string() })),
  cancelled: v.optional(v.boolean(), false),
  code: v.literal(556),
  earthquake: v.optional(v.object({ hypocenter }), { hypocenter: {} }),
  issue: v.object({ time: v.string() }),
});

// P2P writes -1 for "not yet known" (-200 for coordinates); Japan's coordinates are all positive.
const known = (value: number | undefined) => (value === undefined || value < 0 ? null : value);

// One quake gets several reports (intensity first, then hypocentre, then details), newest first.
// They merge into one row so the list shows each quake once with everything known so far.
const mergeReports = (reports: Array<Quake>): Array<Quake> => {
  const byTime = new Map<string, Quake>();

  for (const report of reports) {
    const seen = byTime.get(report.time);

    if (!seen) {
      byTime.set(report.time, report);
      continue;
    }

    seen.depth ??= report.depth;
    seen.hypocenter ??= report.hypocenter;
    seen.lat ??= report.lat;
    seen.lng ??= report.lng;
    seen.magnitude ??= report.magnitude;
    seen.maxScale = seen.maxScale === -1 ? report.maxScale : seen.maxScale;
    seen.prefectures = [...new Set([...seen.prefectures, ...report.prefectures])];
  }

  return [...byTime.values()];
};

export const p2pHistory = v.pipe(
  v.unknown(),
  v.transform((input): P2pReport => ({
    eews: v.parse(lenientArray(eewEvent), input).map(({ areas, cancelled, earthquake, issue }) => ({
      cancelled,
      hypocenter: earthquake.hypocenter.name || null,
      magnitude: known(earthquake.hypocenter.magnitude),
      prefectures: [...new Set(areas.map(({ pref }) => pref))],
      time: issue.time,
    })),
    quakes: mergeReports(
      v.parse(lenientArray(quakeEvent), input).map(({ earthquake, points }) => ({
        depth: known(earthquake.hypocenter.depth),
        hypocenter: earthquake.hypocenter.name || null,
        lat: known(earthquake.hypocenter.latitude),
        lng: known(earthquake.hypocenter.longitude),
        magnitude: known(earthquake.hypocenter.magnitude),
        maxScale: earthquake.maxScale,
        prefectures: [...new Set(points.map(({ pref }) => pref))],
        time: earthquake.time,
        tsunami: earthquake.domesticTsunami,
      })),
    ),
    tsunamis: v.parse(lenientArray(tsunamiEvent), input).map(({ areas, cancelled, issue }) => ({
      areas: areas.map(({ firstHeight, grade, immediate, maxHeight, name }) => ({
        firstHeight: firstHeight.condition ?? firstHeight.arrivalTime ?? null,
        grade,
        immediate,
        maxHeight: maxHeight.description ?? null,
        name,
      })),
      cancelled,
      time: issue.time,
    })),
  })),
);

// Each source arrives on its own: a failed one is `null` here and the page keeps its last saved copy.
export type Section<T> = { data: T; fetchedAt: number } | null;

export type DisasterReport = {
  campaigns: Array<{ id: string; title: string }>;
  jma: Section<WarningReport>;
  office: string;
  p2p: Section<P2pReport>;
  prefecture: Prefecture;
};
