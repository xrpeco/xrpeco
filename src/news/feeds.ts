import * as v from 'valibot';
import { lenientArray } from '../lib/lenientArray.ts';
import { asPrefecture, PREFECTURES, prefectureOfJis, type Prefecture } from '../lib/prefectures.ts';

export const JMA_EXTRA_URL = 'https://www.data.jma.go.jp/developer/xml/feed/extra.xml';
export const JMA_EQVOL_URL = 'https://www.data.jma.go.jp/developer/xml/feed/eqvol.xml';
export const JMA_QUAKE_URL = 'https://www.jma.go.jp/bosai/quake/data/list.json';
export const JMA_TSUNAMI_URL = 'https://www.jma.go.jp/bosai/tsunami/data/list.json';
export const FDMA_DISASTER_URL = 'https://www.fdma.go.jp/disaster/info/index.xml';

export const NEWS_KINDS = [
  'weather',
  'landslide',
  'rain',
  'tornado',
  'volcano',
  'quake',
  'tsunami',
  'damage',
] as const;

type NewsKind = (typeof NEWS_KINDS)[number];

// 3 is pushed; 2 and 1 are listed only. 0 marks a lifted per-office warning: stored, never listed.
export const SEVERITY = { critical: 3, info: 1, warning: 2 } as const;

// 0 lifted (stored, never listed), 1 info, 2 warning, 3 critical (pushed).
export type Severity = 0 | 1 | 2 | 3;

export type NewsItem = {
  id: string;
  kind: NewsKind;
  // Empty: the whole country (volcano and tsunami reports, whose areas are not prefectures).
  prefectures: Array<Prefecture>;
  publishedAt: number;
  severity: Severity;
  summary: string;
  title: string;
  url: string;
};

const newsEntrySchema = v.object({
  id: v.string(),
  kind: v.picklist(NEWS_KINDS),
  prefectures: v.array(v.string()),
  publishedAt: v.number(),
  severity: v.picklist([0, 1, 2, 3]),
  summary: v.string(),
  title: v.string(),
  url: v.string(),
});

export type NewsEntry = v.InferOutput<typeof newsEntrySchema>;

/** Runtime schema for `/api/news` JSON payloads so client callers never rely on `as` casts. */
export const newsResponseSchema = v.object({
  items: v.array(newsEntrySchema),
});

// Stored as `|熊本県|大分県|` so `LIKE '%|熊本県|%'` matches one prefecture; '' is the whole country.
export const joinPrefectures = (prefectures: ReadonlyArray<string>) =>
  prefectures.length > 0 ? `|${prefectures.join('|')}|` : '';

export const splitPrefectures = (joined: string): Array<Prefecture> =>
  joined.split('|').flatMap((name) => asPrefecture(name) || []);

const warningPage = (office: string) =>
  `https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=${office}`;

// Live topic for one prefecture ('' = the whole-country list). See src/news/live.ts.
export const newsTopic = (prefecture: string) => `news:${prefecture || 'all'}`;

const ENTITIES = new Map([
  ['amp', '&'],
  ['apos', "'"],
  ['gt', '>'],
  ['lt', '<'],
  ['quot', '"'],
]);

const unescape = (text: string) =>
  text.replaceAll(/&(amp|apos|gt|lt|quot);/g, (_, name: string) => ENTITIES.get(name) ?? '');

const tag = (entry: string, name: string) =>
  unescape(new RegExp(`<${name}[^>]*>([\\s\\S]*?)</${name}>`).exec(entry)?.[1]?.trim() ?? '');

// Sentences that lift something (解除) say nothing about what is in force now.
const inForce = (text: string) =>
  text
    .split('。')
    .filter((sentence) => !sentence.includes('解除'))
    .join('。');

// JMA words every advisory "注意してください" and every warning "警戒してください"; level-4 and 5 reports
// carry 〈危険警報（…）〉 / 特別警報. Read from the body: some headlines name 特別警報 whatever is in force.
const levelOf = (body: string) => {
  const live = inForce(body);

  return /特別警報|危険警報/.test(live)
    ? SEVERITY.critical
    : live.includes('警戒')
      ? SEVERITY.warning
      : 0;
};

// A volcano report's level is in its headline: 【火山名 桜島 噴火警報（居住地域）】.
const volcanoLevel = (content: string): Severity => {
  const live = inForce(content);

  return /居住地域|噴火警戒レベル[45４５]/.test(live)
    ? SEVERITY.critical
    : live.includes('噴火警報')
      ? SEVERITY.warning
      : 0;
};

// Atom from the JMA XML PULL feeds. The entry carries only a headline, so severity comes from JMA's fixed
// wording and the prefecture from the issuing office code in the file name (its first two digits are JIS).
// Warnings and landslide alerts are a state per office: one row each (`jma-weather:150000`), replaced by the
// office's newest report (the feed lists newest first). A lifted warning stays as severity 0 and leaves the list.
export const parseJmaAtom = (xml: string): Array<NewsItem> => {
  const seen = new Set<string>();

  return xml.split('<entry>').flatMap((entry): Array<NewsItem> => {
    const id = tag(entry, 'id');
    const match = /_(V[A-Z]{3}\d{2})_(\d{6})\.xml$/.exec(id);

    if (!match) {
      return [];
    }

    const [, type, office] = match;
    const content = tag(entry, 'content');
    const headline = /^【([^】]+)】/.exec(content)?.[1] ?? tag(entry, 'title');
    const body = content.replace(/^【[^】]+】/, '').trim();
    const prefecture = prefectureOfJis(office.slice(0, 2));
    const publishedAt = Date.parse(tag(entry, 'updated'));
    const base = { id, publishedAt, summary: body.slice(0, 400), title: headline };

    const local = (
      kind: NewsKind,
      severity: Severity,
      url = warningPage(office),
    ): Array<NewsItem> =>
      severity > 0 && prefecture
        ? [{ ...base, kind, prefectures: [prefecture], severity, url }]
        : [];

    const state = (kind: NewsKind, severity: Severity): Array<NewsItem> => {
      const key = `jma-${kind}:${office}`;

      if (seen.has(key) || !prefecture) {
        return [];
      }

      seen.add(key);

      return [
        { ...base, id: key, kind, prefectures: [prefecture], severity, url: warningPage(office) },
      ];
    };

    switch (type) {
      case 'VPWW53':
        return state('weather', levelOf(body));
      case 'VXWW50':
        return state('landslide', levelOf(body) && SEVERITY.critical);
      case 'VPOA50':
        return local('rain', SEVERITY.warning);
      case 'VPHW50':
        return local('tornado', SEVERITY.info, 'https://www.jma.go.jp/bosai/nowc/');
      case 'VFVO50':
      case 'VFVO56': {
        const severity = type === 'VFVO56' ? SEVERITY.critical : volcanoLevel(content);
        const url = 'https://www.jma.go.jp/bosai/map.html#contents=volcano';

        return severity > 0 ? [{ ...base, kind: 'volcano', prefectures: [], severity, url }] : [];
      }

      default:
        return [];
    }
  });
};

const fdmaItem = v.object({
  guid: v.pipe(v.string(), v.regex(/#\d+$/)),
  pubDate: v.pipe(v.string(), v.transform(Date.parse), v.finite()),
  title: v.pipe(v.string(), v.nonEmpty()),
});

// RSS 2.0 of FDMA's 災害情報一覧: one item per disaster, dated by its first report. The feed was seen a report
// behind the list page (第4報 in the feed, 第5報 on the page), so the title drops its 第N報 and the link goes to the
// list, which carries the newest report. The prefecture is the one the title names; a storm names none.
export const parseFdmaRss = (xml: string): Array<NewsItem> =>
  xml
    .split('<item>')
    .slice(1)
    .flatMap((item): Array<NewsItem> => {
      const parsed = v.safeParse(fdmaItem, {
        guid: tag(item, 'guid'),
        pubDate: tag(item, 'pubDate'),
        title: tag(item, 'title'),
      });

      if (!parsed.success) {
        return [];
      }

      const { guid, pubDate, title } = parsed.output;
      const name = title.replace(/（第[^）]*報[^）]*）$/, '');

      return [
        {
          id: `fdma:${guid.slice(guid.lastIndexOf('#') + 1)}`,
          kind: 'damage',
          prefectures: PREFECTURES.filter((prefecture) => name.includes(prefecture)),
          publishedAt: pubDate,
          severity: SEVERITY.info,
          summary: '消防庁 災害情報一覧',
          title: name,
          url: new URL(guid, FDMA_DISASTER_URL).href,
        },
      ];
    });

export const quakeList = lenientArray(
  v.object({
    anm: v.optional(v.string(), ''),
    at: v.string(),
    eid: v.string(),
    int: v.optional(v.array(v.object({ code: v.string(), maxi: v.optional(v.string(), '') })), []),
    mag: v.optional(v.string(), ''),
    maxi: v.optional(v.string(), ''),
    ttl: v.string(),
  }),
);

export const tsunamiList = lenientArray(
  v.object({
    anm: v.optional(v.string(), ''),
    eid: v.string(),
    ift: v.optional(v.string(), ''),
    kind: v.optional(v.array(v.object({ kind: v.string() })), []),
    rdt: v.string(),
  }),
);

const MAX_INTENSITY = new Map<string, readonly [string, Severity]>([
  ['3', ['3', SEVERITY.info]],
  ['4', ['4', SEVERITY.warning]],
  ['5+', ['5強', SEVERITY.critical]],
  ['5-', ['5弱', SEVERITY.critical]],
  ['6+', ['6強', SEVERITY.critical]],
  ['6-', ['6弱', SEVERITY.critical]],
  ['7', ['7', SEVERITY.critical]],
]);

// JMA's bosai list: newest report first, several reports (速報, 震源・震度情報, corrections) per event.
// One item per event, from its newest report that states an intensity: a later epicentre-only update
// (震源に関する情報, 震源要素更新) has `maxi: ''` and must not hide it.
export const parseJmaQuakes = (quakes: v.InferOutput<typeof quakeList>): Array<NewsItem> => {
  const seen = new Set<string>();

  return quakes.flatMap((quake): Array<NewsItem> => {
    if (!quake.maxi || seen.has(quake.eid)) {
      return [];
    }

    seen.add(quake.eid);

    const intensity = MAX_INTENSITY.get(quake.maxi);

    if (!intensity) {
      return [];
    }

    const [label, severity] = intensity;

    // `int` lists every prefecture that felt the quake at all (a 5弱 event reaches 14, most at 震度1 or 2); each
    // carries its own maximum. Only those that felt 震度3 or more are named, so the others are neither listed
    // under nor pushed this event.
    const prefectures = quake.int.flatMap(({ code, maxi }) =>
      MAX_INTENSITY.has(maxi) ? (prefectureOfJis(code) ?? []) : [],
    );

    const where = quake.anm || prefectures.join('・');

    return [
      {
        id: `jma-quake:${quake.eid}`,
        kind: 'quake',
        prefectures,
        publishedAt: Date.parse(quake.at),
        severity,
        summary: [quake.ttl, where, quake.mag ? `M${quake.mag}` : '', `最大震度${label}`]
          .filter(Boolean)
          .join(' '),
        title: `震度${label} ${where}`.trim(),
        url: `https://www.data.jma.go.jp/multi/quake/quake_detail.html?eventID=${quake.eid}&lang=jp`,
      },
    ];
  });
};

// Tsunami areas are coastlines, not prefectures, so a tsunami item goes to the whole country.
export const parseJmaTsunami = (reports: v.InferOutput<typeof tsunamiList>): Array<NewsItem> => {
  const seen = new Set<string>();

  return reports.flatMap((report): Array<NewsItem> => {
    if (seen.has(report.eid)) {
      return [];
    }

    seen.add(report.eid);

    const allKinds = report.kind.map(({ kind }) => kind);
    const active = allKinds.filter((kind) => !kind.includes('解除'));
    const cleared = report.ift === '取消' || allKinds.some((kind) => kind.includes('解除'));

    const severity =
      report.ift === '取消'
        ? 0
        : active.some((kind) => kind.includes('津波警報'))
          ? SEVERITY.critical
          : active.some((kind) => kind.includes('津波注意報'))
            ? SEVERITY.warning
            : 0;

    return severity > 0 || cleared
      ? [
          {
            id: `jma-tsunami:${report.eid}`,
            kind: 'tsunami',
            prefectures: [],
            publishedAt: Date.parse(report.rdt),
            severity,
            summary: `${report.anm} ${(active.length > 0 ? active : allKinds).join('、')}`.trim(),
            title:
              severity > 0
                ? (active.find((kind) => kind.includes('警報')) ?? active[0] ?? '津波情報')
                : report.ift === '取消'
                  ? '津波情報（取消）'
                  : '津波警報・注意報解除',
            url: 'https://www.jma.go.jp/bosai/map.html#contents=tsunami',
          },
        ]
      : [];
  });
};
