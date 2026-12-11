// Spelled as the P2P quake API spells `points[].pref`, so a campaign matches without a lookup table.
export const PREFECTURES = [
  '北海道',
  '青森県',
  '岩手県',
  '宮城県',
  '秋田県',
  '山形県',
  '福島県',
  '茨城県',
  '栃木県',
  '群馬県',
  '埼玉県',
  '千葉県',
  '東京都',
  '神奈川県',
  '新潟県',
  '富山県',
  '石川県',
  '福井県',
  '山梨県',
  '長野県',
  '岐阜県',
  '静岡県',
  '愛知県',
  '三重県',
  '滋賀県',
  '京都府',
  '大阪府',
  '兵庫県',
  '奈良県',
  '和歌山県',
  '鳥取県',
  '島根県',
  '岡山県',
  '広島県',
  '山口県',
  '徳島県',
  '香川県',
  '愛媛県',
  '高知県',
  '福岡県',
  '佐賀県',
  '長崎県',
  '熊本県',
  '大分県',
  '宮崎県',
  '鹿児島県',
  '沖縄県',
] as const;

export type Prefecture = (typeof PREFECTURES)[number];

export const asPrefecture = (value: string | null | undefined): Prefecture | '' =>
  PREFECTURES.find((name) => name === value) ?? '';

// Same order as PREFECTURES. Only what is shown changes with the language; values, URLs and the stored data stay Japanese.
const ENGLISH = [
  'Hokkaido',
  'Aomori',
  'Iwate',
  'Miyagi',
  'Akita',
  'Yamagata',
  'Fukushima',
  'Ibaraki',
  'Tochigi',
  'Gunma',
  'Saitama',
  'Chiba',
  'Tokyo',
  'Kanagawa',
  'Niigata',
  'Toyama',
  'Ishikawa',
  'Fukui',
  'Yamanashi',
  'Nagano',
  'Gifu',
  'Shizuoka',
  'Aichi',
  'Mie',
  'Shiga',
  'Kyoto',
  'Osaka',
  'Hyogo',
  'Nara',
  'Wakayama',
  'Tottori',
  'Shimane',
  'Okayama',
  'Hiroshima',
  'Yamaguchi',
  'Tokushima',
  'Kagawa',
  'Ehime',
  'Kochi',
  'Fukuoka',
  'Saga',
  'Nagasaki',
  'Kumamoto',
  'Oita',
  'Miyazaki',
  'Kagoshima',
  'Okinawa',
] as const satisfies { length: (typeof PREFECTURES)['length'] };

/**
 * A prefecture as a reader of `locale` names it. Japanese and Chinese readers keep the kanji; every other locale gets
 * the English name. Text that is not a prefecture is returned as it is.
 */
export const prefectureName = (name: string, locale: string) =>
  /^(ja|zh)/.test(locale) ? name : (ENGLISH[PREFECTURES.indexOf(name as Prefecture)] ?? name);

// JIS X 0401 numbers prefectures in this order ('01' 北海道 … '47' 沖縄県). ISO 3166-2:JP, Cloudflare's `regionCode`
// for Japan and the first two digits of JMA office and municipality codes all use it.
export const prefectureOfJis = (code: string | undefined): Prefecture | null => {
  const index = code && /^\d{2}$/.test(code) ? Number(code) - 1 : -1;

  return PREFECTURES[index] ?? null;
};
