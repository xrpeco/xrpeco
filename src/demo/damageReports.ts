import type { DamageReport } from '../relief/oracle.ts';

// What the damage oracle (src/relief/oracle.ts) reads besides the municipal tally. Both are synthetic, like the tallies
// in scenario.ts: the scenario's quake has not happened. Nothing here decides a payout.

/**
 * The scenario's quake as P2P Earthquake Information would publish it (code 551, JMA's detailed intensity report, the
 * feed src/disaster/quake.ts reads). Synthetic, so its id says so; the stations are one per ward, named as JMA names
 * them. Scale is P2P's: 45 = 5 Lower, 50 = 5 Upper, 55 = 6 Lower, 60 = 6 Upper, 70 = 7.
 */
export const SCENARIO_QUAKE_RECORD = {
  code: 551,
  earthquake: {
    domesticTsunami: 'None',
    foreignTsunami: 'Unknown',
    hypocenter: { depth: 28, latitude: 35.6, longitude: 139.9, magnitude: 7.1, name: '東京湾北部' },
    maxScale: 60,
    time: '2026/12/10 05:42:00',
  },
  id: 'synthetic-JMA-2026-TOKYO-BAY-M71-D2',
  issue: { correct: 'None', source: '気象庁', time: '2026/12/10 05:46:00', type: 'DetailScale' },
  points: [
    { addr: '墨田区横川', isArea: false, pref: '東京都', scale: 60 },
    { addr: '台東区東上野', isArea: false, pref: '東京都', scale: 55 },
    { addr: '江東区東陽', isArea: false, pref: '東京都', scale: 55 },
    { addr: '江戸川区中央', isArea: false, pref: '東京都', scale: 50 },
    { addr: '千代田区大手町', isArea: false, pref: '東京都', scale: 45 },
  ],
  time: '2026/12/10 05:46:12.345',
} as const;

/** Each ward's name as the quake feed's station names begin with it, by local government code. */
export const WARD_NAMES_JA = {
  '13101': '千代田区',
  '13106': '台東区',
  '13107': '墨田区',
  '13108': '江東区',
  '13123': '江戸川区',
} satisfies Record<string, string>;

/**
 * Geolocated free-text reports as residents and volunteers would post them in the hours after the quake, in Japanese
 * and English. Some repeat an earlier report, some carry no count of homes, one is a rumor and one is outside the
 * five wards. Without the repeats, the counts a careful reader finds come close to each ward's tally in scenario.ts,
 * not exactly to it.
 */
export const DAMAGE_REPORTS: ReadonlyArray<DamageReport> = [
  {
    id: 'r01',
    lat: 35.7158,
    lng: 139.8172,
    minutesAfter: 38,
    text: '京島2丁目、古い木造住宅が並んで倒壊。全壊は約120棟、半壊も60棟ほど。町会で数えた数字です #墨田区',
  },
  {
    id: 'r02',
    lat: 35.7101,
    lng: 139.8128,
    minutesAfter: 52,
    text: '押上1丁目付近で火災。消防団によると延焼で全焼した住宅は95世帯。',
  },
  {
    id: 'r03',
    lat: 35.7179,
    lng: 139.8231,
    minutesAfter: 64,
    text: 'Kyojima 3-chome: about 140 homes collapsed and 110 are half-destroyed. Volunteers are going door to door.',
  },
  {
    id: 'r04',
    lat: 35.716,
    lng: 139.817,
    minutesAfter: 71,
    text: 'さっきの京島二丁目の件、倒壊120棟・半壊60棟で合ってます。同じ区画の再投稿です',
  },
  {
    id: 'r05',
    lat: 35.7212,
    lng: 139.8236,
    minutesAfter: 95,
    text: '八広・東向島：全壊50戸、半壊120戸。水道管の破裂で床上まで浸水し、住めない家が90戸。',
  },
  {
    id: 'r06',
    lat: 35.7105,
    lng: 139.816,
    minutesAfter: 110,
    text: '墨田区役所前で給水やってます。ポリタンク持参で',
  },
  {
    id: 'r07',
    lat: 35.652,
    lng: 139.793,
    minutesAfter: 41,
    text: 'Toyosu 5-chome: liquefaction. 35 houses destroyed, 20 half-destroyed.',
  },
  {
    id: 'r08',
    lat: 35.658,
    lng: 139.801,
    minutesAfter: 58,
    text: '東雲1丁目、全壊25棟・半壊18棟。液状化で傾いた家が多いです',
  },
  {
    id: 'r09',
    lat: 35.6555,
    lng: 139.799,
    minutesAfter: 83,
    text: '豊洲の運河沿い、床上浸水で当面住めない住宅が30戸',
  },
  {
    id: 'r10',
    lat: 35.6522,
    lng: 139.7932,
    minutesAfter: 90,
    text: 'Reposting the Toyosu 5-chome count: 35 destroyed, 20 half-destroyed (same block as before).',
  },
  {
    id: 'r11',
    lat: 35.654,
    lng: 139.795,
    minutesAfter: 33,
    text: '豊洲のタワマンが全部倒れたって本当？（未確認）',
  },
  {
    id: 'r12',
    lat: 35.7125,
    lng: 139.796,
    minutesAfter: 47,
    text: '浅草3丁目、木造長屋が倒壊。全壊45世帯',
  },
  {
    id: 'r13',
    lat: 35.719,
    lng: 139.793,
    minutesAfter: 66,
    text: 'Senzoku 1-chome by the shopping street: 40 homes destroyed and 35 half-destroyed.',
  },
  {
    id: 'r14',
    lat: 35.717,
    lng: 139.7985,
    minutesAfter: 102,
    text: '千束2丁目 全壊20棟、半壊25棟。倒れたビルのがれきが積もって住めない家が30軒',
  },
  {
    id: 'r15',
    lat: 35.7127,
    lng: 139.7962,
    minutesAfter: 118,
    text: 'Asakusa 3-chome again: the 45 row-house households I posted about earlier, all lost.',
  },
  {
    id: 'r16',
    lat: 35.705,
    lng: 139.84,
    minutesAfter: 55,
    text: '平井5丁目、全壊7棟、半壊20棟',
  },
  {
    id: 'r17',
    lat: 35.709,
    lng: 139.847,
    minutesAfter: 80,
    text: 'Koiwa: 5 homes destroyed, 20 half-destroyed, 60 flooded above floor level after a canal wall broke.',
  },
  {
    id: 'r18',
    lat: 35.706,
    lng: 139.842,
    minutesAfter: 36,
    text: 'Hirai station: trains stopped, long line for the buses.',
  },
  {
    id: 'r19',
    lat: 35.683,
    lng: 139.765,
    minutesAfter: 44,
    text: '丸の内、ビルのガラスが落ちてます。住宅の被害は聞いてません',
  },
  {
    id: 'r20',
    lat: 35.686,
    lng: 139.769,
    minutesAfter: 75,
    text: 'Behind Otemachi station two old houses are half-destroyed.',
  },
  {
    id: 'r21',
    lat: 35.508,
    lng: 139.682,
    minutesAfter: 61,
    text: '横浜市鶴見区、全壊3棟',
  },
];
