import { readFileSync } from 'node:fs';
import * as v from 'valibot';
import { describe, expect, test } from 'vite-plus/test';
import {
  parseFdmaRss,
  parseJmaAtom,
  parseJmaQuakes,
  parseJmaTsunami,
  quakeList,
  tsunamiList,
} from '../feeds.ts';

// news.severity as stored in D1: push and the alert banner compare these numbers.
const [info, warning, critical] = [1, 2, 3];

// Trimmed from the live feeds on 2026-11-21 (extra_l.xml, eqvol.xml, bosai quake/tsunami list.json).
const fixture = (name: string) =>
  readFileSync(new URL(`fixtures/${name}`, import.meta.url), 'utf8');

const entry = (id: string, content: string) =>
  `<entry><id>https://www.data.jma.go.jp/developer/xml/data/${id}.xml</id><updated>2026-11-21T00:00:00Z</updated><content type="text">${content}</content></entry>`;

const tsunamiReport = (eid: string, kind: string) => ({
  anm: '三陸沖',
  eid,
  ift: '発表',
  kind: [{ kind }],
  rdt: '2026-11-21T10:03:00+09:00',
});

describe('parseJmaAtom', () => {
  test('one state row per office for warnings, advisories and all-clears at 0', () => {
    const items = parseJmaAtom(fixture('extra.xml'));

    expect(
      items.map(({ id, prefectures, severity }) => [id, prefectures.join(), severity]),
    ).toEqual([
      ['jma-weather:150000', '新潟県', critical],
      ['jma-weather:460040', '鹿児島県', 0],
      ['jma-weather:474000', '沖縄県', 0],
      ['jma-landslide:150000', '新潟県', critical],
      [
        'https://www.data.jma.go.jp/developer/xml/data/20261121063305_0_VPHW50_170000.xml',
        '石川県',
        info,
      ],
    ]);
    expect(items[0]).toMatchObject({
      publishedAt: Date.parse('2026-11-21T10:42:35Z'),
      title: '新潟県気象警報・注意報',
      url: 'https://www.jma.go.jp/bosai/warning/#area_type=offices&area_code=150000',
    });
  });

  test('ignores the earthquake entries of eqvol (quakes come from the bosai list)', () => {
    expect(parseJmaAtom(fixture('eqvol.xml'))).toEqual([]);
  });

  test('grades plain warnings, special warnings and volcano reports', () => {
    const items = parseJmaAtom(
      [
        entry(
          'a_0_VPWW53_130000',
          '【東京都気象警報・注意報】東京地方では、暴風に警戒してください。',
        ),
        entry('b_0_VPWW53_130000', '【東京都気象警報・注意報】注意報を解除します。'),
        entry(
          'b_0_VPWW53_140000',
          '【神奈川県気象特別警報・警報・注意報】〈特別警報（大雨）〉東部では、大雨に最大級の警戒をしてください。',
        ),
        entry(
          'c_0_VXWW50_150000',
          '【新潟県レベル４土砂災害危険警報】新潟県のレベル４土砂災害危険警報を全て解除します。',
        ),
        entry(
          'd_0_VFVO50_010000',
          '【火山名　桜島　噴火警報（居住地域）】桜島で噴火警戒レベルを５に引き上げ。',
        ),
        entry('e_0_VFVO50_010000', '【火山名　阿蘇山　噴火予報】噴火警報を解除します。'),
        entry('f_0_VFVO56_010000', '【火山名　新燃岳　噴火速報】噴火が発生しました。'),
        entry('g_0_VPOA50_460100', '【鹿児島県記録的短時間大雨情報】１時間に約１２０ミリ。'),
      ].join(''),
    );

    // The second Tokyo report is older (the feed is newest first), so the warning stands.
    expect(
      items.map(({ kind, prefectures, severity }) => [kind, prefectures.join(), severity]),
    ).toEqual([
      ['weather', '東京都', warning],
      ['weather', '神奈川県', critical],
      ['landslide', '新潟県', 0],
      ['volcano', '', critical],
      ['volcano', '', critical],
      ['rain', '鹿児島県', warning],
    ]);
  });
});

describe('parseJmaQuakes', () => {
  test('one item per event from its newest report with an intensity, 3 and up', () => {
    const items = parseJmaQuakes(v.parse(quakeList, JSON.parse(fixture('quake.json'))));

    expect(items.map(({ id, severity, title }) => [id, severity, title])).toEqual([
      ['jma-quake:20261120214603', warning, '震度4 熊本県天草・芦北地方'],
      ['jma-quake:20261119022225', critical, '震度5弱 熊本県天草・芦北地方'],
    ]);
    expect(items[1].prefectures.slice(0, 3)).toEqual(['熊本県', '宮崎県', '鹿児島県']);
    expect(items[1].url).toBe(
      'https://www.data.jma.go.jp/multi/quake/quake_detail.html?eventID=20261119022225&lang=jp',
    );
  });

  test('an event is listed only under prefectures that felt 震度3 or more', () => {
    const [item] = parseJmaQuakes(
      v.parse(quakeList, [
        {
          anm: '熊本県天草・芦北地方',
          at: '2026-11-19T02:22:00+09:00',
          eid: 'e1',
          int: [
            { code: '43', maxi: '5-' },
            { code: '45', maxi: '4' },
            { code: '40', maxi: '3' },
            { code: '35', maxi: '2' },
            { code: '13', maxi: '1' },
          ],
          mag: '5.1',
          maxi: '5-',
          ttl: '震源・震度情報',
        },
      ]),
    );

    expect(item.prefectures).toEqual(['熊本県', '宮崎県', '福岡県']);
    expect(item.severity).toBe(3);
  });

  test('unreadable lists and entries yield nothing', () => {
    expect(parseJmaQuakes(v.parse(quakeList, {}))).toEqual([]);
    expect(parseJmaQuakes(v.parse(quakeList, [null, { eid: 1 }]))).toEqual([]);
  });
});

describe('parseJmaTsunami', () => {
  test('a forecast (slight sea-level change) is not news', () => {
    expect(parseJmaTsunami(v.parse(tsunamiList, JSON.parse(fixture('tsunami.json'))))).toEqual([]);
  });

  test('warnings go to the whole country', () => {
    expect(
      parseJmaTsunami([
        tsunamiReport('20261121100312', '津波警報'),
        tsunamiReport('20261121100312', '津波注意報'),
        tsunamiReport('20261121101845', '津波注意報'),
      ]).map(({ id, prefectures, severity }) => [id, prefectures.length, severity]),
    ).toEqual([
      ['jma-tsunami:20261121100312', 0, critical],
      ['jma-tsunami:20261121101845', 0, warning],
    ]);
  });

  test('cancellation and lifted warnings emit severity 0 to clear stored critical alerts', () => {
    const lifted = parseJmaTsunami([tsunamiReport('20261121100312', '津波警報解除')]);
    expect(lifted).toMatchObject([{ id: 'jma-tsunami:20261121100312', severity: 0 }]);

    const cancelled = parseJmaTsunami([
      { ...tsunamiReport('20261121101845', '津波警報'), ift: '取消' },
    ]);

    expect(cancelled).toMatchObject([{ id: 'jma-tsunami:20261121101845', severity: 0 }]);
  });
});

describe('parseFdmaRss', () => {
  // fdma-disaster.xml is the live 災害情報一覧 feed of 2026-12-08, unedited.
  test('one info item per disaster, without its report number, under the prefecture its title names', () => {
    const items = parseFdmaRss(fixture('fdma-disaster.xml'));

    expect(items).toHaveLength(15);
    expect(items[0]).toEqual({
      id: 'fdma:070343',
      kind: 'damage',
      prefectures: ['熊本県'],
      publishedAt: Date.parse('2026-11-19T03:18:04+09:00'),
      severity: info,
      summary: '消防庁 災害情報一覧',
      title: '熊本県天草・芦北地方を震源とする地震による被害及び消防機関等の対応状況',
      url: 'https://www.fdma.go.jp/disaster/info/#070343',
    });
    // 第N報 cut from all, the full-width （第２報） included.
    expect(items.filter(({ title }) => title.endsWith('）'))).toEqual([]);
    // Storms, rain and volcanoes name no prefecture and go to the whole country; 千葉豪雨 is not 千葉県.
    expect(
      items.flatMap(({ id, prefectures }) =>
        prefectures.length > 0 ? [[id, prefectures.join()]] : [],
      ),
    ).toEqual([
      ['fdma:070343', '熊本県'],
      ['fdma:070329', '愛知県'],
      ['fdma:070313', '千葉県'],
      ['fdma:070124', '茨城県'],
      ['fdma:070122', '静岡県'],
    ]);
  });
});
