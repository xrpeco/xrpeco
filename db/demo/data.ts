import { SEED_ANPI, SEED_BOXES, type SeedBox } from '../../src/demo/prodSeedData.ts';
import { DISASTER_ZONES } from '../../src/demo/scenario.ts';
import type { Prefecture } from '../../src/lib/prefectures.ts';
import type { PostKind } from '../../src/social/post.ts';
import type { AnpiStatus } from '../../src/xrpl/anpi.ts';

// Sample rows for local development: two disasters from the JMA fixtures in src/news/__tests__/fixtures, plus
// everyday charity and SONAE boxes. Wallet names are keys into .void/seed-wallets.json.

// Dev-only passwords; `demo:seed` refuses to run unless the network is testnet.
export const users = [
  {
    data: { username: 'organizer' },
    email: 'organizer@xrp.eco',
    name: '天草たすけあいネット',
    password: 'eco-organizer-dev',
  },
  {
    data: { username: 'organizer2' },
    email: 'organizer2@xrp.eco',
    name: 'ゆきぐに灯油便',
    password: 'eco-organizer2-dev',
  },
  {
    data: { username: 'admin' },
    email: 'admin@xrp.eco',
    name: 'xrpeco 運営',
    password: 'eco-admin-dev',
    role: 'admin',
  },
] as const;

const jst = (time: string) => new Date(`${time}+09:00`);

export type SeedCampaign = Omit<SeedBox, 'payee'> & {
  payees: Array<{ label: string; wallet: string }>;
};

// The boxes the deployed app also seeds come from prodSeedData, so the two copies cannot drift.
const shared = (id: string): SeedCampaign => {
  const box = SEED_BOXES.find((seed) => seed.id === id);
  if (!box) {
    throw new Error(`No prod seed box ${id}`);
  }
  const { payee, ...rest } = box;
  return { ...rest, payees: payee ? [{ label: payee.label, wallet: payee.shop }] : [] };
};

// Each campaign's `id` is also the name of its wallet.
export const campaigns: Array<SeedCampaign> = [
  shared('amakusa-meals'),
  {
    createdAt: jst('2026-12-06T09:30:00'),
    deadline: jst('2026-12-31T23:59:00'),
    description:
      '芦北町の佐敷地区では、瓦がずれた家が 60 軒ほどあります。週末に雨の予報が出ているので、ブルーシートと土のう袋を先に配ります。張るのは地元の消防団と、登録したボランティアです。',
    goalXrp: 1500,
    id: 'ashikita-roofs',
    kind: 'RELIEF',
    lat: 32.299,
    lng: 130.5,
    owner: 'organizer',
    payees: [{ label: '芦北のホームセンター', wallet: 'hardware-ashikita' }],
    place: '芦北町 佐敷地区',
    prefecture: '熊本県',
    beneficiary: 'ブルーシート、土のう袋、ロープの購入と運搬',
    title: '芦北町の屋根にブルーシートと土のうを',
    updates: [
      {
        at: jst('2026-12-07T18:00:00'),
        body: 'まず 40 軒分のブルーシートを手配しました。張る日程は掲示板でお知らせします。',
      },
    ],
  },
  shared('niigata-kerosene'),
  {
    createdAt: jst('2026-12-01T10:00:00'),
    deadline: jst('2027-03-31T23:59:00'),
    description:
      '能登の仮設住宅で暮らす高齢の方を週に 1 度訪ね、月に 1 度は集会所でお茶会を開いています。ひとり暮らしの方が多く、話し相手になることが一番の見守りです。',
    goalXrp: 800,
    id: 'noto-mimamori',
    kind: 'RELIEF',
    lat: 37.39,
    lng: 136.899,
    owner: 'organizer2',
    payees: [],
    place: '輪島市 仮設住宅団地の集会所',
    prefecture: '石川県',
    beneficiary: '見守り訪問の交通費とお茶会の材料',
    title: '能登の仮設住宅 見守りとお茶会',
    updates: [
      {
        at: jst('2026-12-03T16:00:00'),
        body: '11 月のお茶会には 23 人が来てくれました。次回は 12 月 8 日です。',
      },
    ],
  },
  shared('tokyo-kodomo'),
  shared('kumamoto-sonae'),
  shared('shizuoka-sonae'),
  {
    createdAt: jst('2026-12-02T15:00:00'),
    deadline: null,
    description:
      '黒潮町の津波避難タワー 6 基に置く水と非常食を、震度 6 弱以上の地震が起きたらすぐに入れ替え、追加します。',
    goalXrp: 3000,
    id: 'kochi-sonae',
    kind: 'SONAE',
    lat: 33.04,
    lng: 133.06,
    owner: 'organizer2',
    payees: [],
    place: '黒潮町 津波避難タワー',
    prefecture: '高知県',
    beneficiary: '避難タワーの水と非常食',
    title: '津波避難タワーの備蓄を厚くする',
    updates: [],
  },
  // Deadline passed and reported: the thank-you crane and the early-pledge bonus only show on such a box.
  shared('niigata-sonae'),
  shared('noto-water'),
  {
    createdAt: jst('2026-12-05T14:00:00'),
    deadline: jst('2027-03-15T23:59:00'),
    description:
      '石巻市の沿岸地区にある自主防災倉庫へ、停電時でもスマホ充電や照明に使えるソーラー発電パネルと蓄電池を配備します。',
    goalXrp: 3500,
    id: 'miyagi-shelter',
    kind: 'RELIEF',
    lat: 38.434,
    lng: 141.303,
    owner: 'organizer',
    payees: [{ label: '石巻ソーラー電機', wallet: 'solar-ishinomaki' }],
    place: '石巻市 渡波地区 自主防災倉庫',
    prefecture: '宮城県',
    beneficiary: 'ポータブル電源 6 台とソーラーパネル 6 枚',
    title: '沿岸の防災倉庫に非常用ソーラー電源を整備',
    updates: [
      {
        at: jst('2026-12-07T11:00:00'),
        body: '町内会と設置場所の確認を終えました。まず 2 台分の発注準備を進めています。',
      },
    ],
  },
  shared('osaka-foodbank'),
  shared('hokkaido-winter'),
  {
    createdAt: jst('2026-12-03T11:00:00'),
    deadline: null,
    description:
      '沖縄県で震度 6 弱以上の地震が発生した際、離島への緊急輸送が止まる最初の 72 時間を支える水・乾パン・簡易浄水器を那覇港から送り出します。',
    goalXrp: 3500,
    id: 'okinawa-typhoon',
    kind: 'SONAE',
    lat: 26.212,
    lng: 127.679,
    owner: 'organizer2',
    payees: [],
    place: '那覇市 防災備蓄拠点 (離島向け)',
    prefecture: '沖縄県',
    beneficiary: '離島向け飲料水・非常食・簡易浄水器',
    title: '離島の孤立に備える 沖縄 72 時間備蓄基金',
    updates: [],
  },
  {
    createdAt: jst('2026-12-02T09:00:00'),
    deadline: null,
    description:
      '兵庫県で震度 6 弱以上の地震が起きたとき、地域の診療所と避難所へ応急処置キット・常備薬・衛生用品を即座に届ける備えの基金です。',
    goalXrp: 4500,
    id: 'hyogo-sonae',
    kind: 'SONAE',
    lat: 34.69,
    lng: 135.195,
    owner: 'organizer',
    payees: [],
    place: '神戸市 中央区・長田区 避難所',
    prefecture: '兵庫県',
    beneficiary: '応急処置キット・衛生用品・お薬手帳コピー支援',
    title: '都市直下地震に備える 神戸の医療・応急基金',
    updates: [],
  },
];

export const people = ['haruka', 'kenji', 'mei', 'sato', 'yuta', 'aiko', 'daiki', 'ren'] as const;

export const payees = [
  'shop-amakusa',
  'hardware-ashikita',
  'fuel-niigata',
  'water-suzu',
  'solar-ishinomaki',
  'food-osaka',
] as const;

const at = (time: string) => Math.floor(jst(time).getTime() / 1000);

export type SeedPost = {
  area: string;
  at: number;
  body: string;
  kind: PostKind;
  prefecture: Prefecture;
  wallet: string;
};

export const posts: Array<SeedPost> = [
  {
    area: '32.59,130.43',
    at: at('2026-11-18T21:10:00'),
    body: '大矢野の体育館に避難しました。家族 4 人とも無事です。毛布が足りていません。',
    kind: 'NEED',
    prefecture: '熊本県',
    wallet: 'haruka',
  },
  {
    area: '32.59,130.43',
    at: at('2026-11-19T18:00:00'),
    body: '今夜 18 時半から体育館の入口で夕食を配ります。1 人 1 食、並ばずに受け取れるよう番号札を配ります。',
    kind: 'INFO',
    prefecture: '熊本県',
    wallet: 'amakusa-meals',
  },
  {
    area: '32.30,130.50',
    at: at('2026-11-19T12:20:00'),
    body: '軽トラックが 1 台空いています。佐敷地区でブルーシートや土のうを運ぶ人、声をかけてください。',
    kind: 'OFFER',
    prefecture: '熊本県',
    wallet: 'mei',
  },
  {
    area: '32.30,130.50',
    at: at('2026-11-20T09:40:00'),
    body: '佐敷の国道沿いで瓦が落ちています。歩くときは道の真ん中寄りを通ってください。',
    kind: 'INFO',
    prefecture: '熊本県',
    wallet: 'ashikita-roofs',
  },
  {
    area: '32.59,130.43',
    at: at('2026-11-20T22:30:00'),
    body: '祖母と連絡がつきました。上天草の親戚の家にいて元気です。',
    kind: 'SAFE',
    prefecture: '熊本県',
    wallet: 'haruka',
  },
  {
    area: '35.68,139.77',
    at: at('2026-11-20T12:00:00'),
    body: '東京から寄付しました。募金箱のページで、自分の寄付が台帳に載ったのを確かめられました。',
    kind: 'INFO',
    prefecture: '東京都',
    wallet: 'kenji',
  },
  {
    area: '37.23,138.96',
    at: at('2026-11-21T20:15:00'),
    body: '集落の道が土砂で塞がりました。12 世帯、けが人はいませんが灯油が残りわずかです。',
    kind: 'NEED',
    prefecture: '新潟県',
    wallet: 'sato',
  },
  {
    area: '37.23,138.96',
    at: at('2026-11-21T23:40:00'),
    body: '灯油 10 缶を集落に届けました。明日は毛布を運びます。歩ける方、手伝ってください。',
    kind: 'INFO',
    prefecture: '新潟県',
    wallet: 'niigata-kerosene',
  },
  {
    area: '37.39,136.90',
    at: at('2026-11-10T15:30:00'),
    body: 'お茶会で編み物を教えてくれる方を探しています。毛糸はこちらで用意します。',
    kind: 'NEED',
    prefecture: '石川県',
    wallet: 'noto-mimamori',
  },
  {
    area: '33.59,130.40',
    at: at('2026-11-21T08:00:00'),
    body: '福岡から週末に熊本へ行けます。避難所の片付けや配布の手伝いができます。',
    kind: 'OFFER',
    prefecture: '福岡県',
    wallet: 'mei',
  },
  {
    area: '32.58,130.44',
    at: at('2026-11-21T09:15:00'),
    body: '上天草市役所前で給水車が 17 時まで出ています。ポリタンクの貸し出しもありました。',
    kind: 'INFO',
    prefecture: '熊本県',
    wallet: 'yuta',
  },
  {
    area: '32.59,130.43',
    at: at('2026-11-21T10:40:00'),
    body: '乳児用の液体ミルクと紙おむつ (M サイズ) があと 1 日分しかありません。大矢野の避難所にいます。',
    kind: 'NEED',
    prefecture: '熊本県',
    wallet: 'aiko',
  },
  {
    area: '32.80,130.71',
    at: at('2026-11-21T11:20:00'),
    body: '熊本市内から液体ミルク 24 本とおむつ 3 パックを昼過ぎに大矢野へ届けます。',
    kind: 'OFFER',
    prefecture: '熊本県',
    wallet: 'daiki',
  },
  {
    area: '37.24,138.95',
    at: at('2026-11-21T13:05:00'),
    body: '国道 252 号の魚沼方面は片側交互通行になりました。チェーン装着が必要です。',
    kind: 'INFO',
    prefecture: '新潟県',
    wallet: 'ren',
  },
  {
    area: '37.23,138.96',
    at: at('2026-11-21T14:30:00'),
    body: '母と妹は小出の公民館に避難済みです。携帯の充電もできています。',
    kind: 'SAFE',
    prefecture: '新潟県',
    wallet: 'sato',
  },
  {
    area: '37.44,137.26',
    at: at('2026-11-19T16:10:00'),
    body: '珠洲の仮設団地で水道管の保温材巻きを手伝える方、日曜の午前中に募集しています。',
    kind: 'NEED',
    prefecture: '石川県',
    wallet: 'noto-water',
  },
  {
    area: '37.39,136.90',
    at: at('2026-11-20T11:00:00'),
    body: '輪島の朝市通り近くで温かい豚汁の炊き出しがあります。14 時まで。',
    kind: 'OFFER',
    prefecture: '石川県',
    wallet: 'yuta',
  },
  {
    area: '38.43,141.30',
    at: at('2026-11-20T15:20:00'),
    body: '石巻・渡波の防災倉庫で非常用バッテリーの点検会をしました。近隣の方は誰でも使えます。',
    kind: 'INFO',
    prefecture: '宮城県',
    wallet: 'miyagi-shelter',
  },
  {
    area: '34.69,135.50',
    at: at('2026-11-21T09:00:00'),
    body: '生野区のフードパントリーで余剰のレトルトカレー 30 食分を配布しています。本日 16 時まで。',
    kind: 'OFFER',
    prefecture: '大阪府',
    wallet: 'osaka-foodbank',
  },
  {
    area: '34.87,138.32',
    at: at('2026-11-20T17:45:00'),
    body: '焼津沿岸の津波避難ビル 3 か所で、夜間の誘導灯テストが無事に終わりました。',
    kind: 'INFO',
    prefecture: '静岡県',
    wallet: 'daiki',
  },
  {
    area: '35.78,139.80',
    at: at('2026-11-21T16:00:00'),
    body: '足立区の子ども食堂、今週の土曜はカレーを作ります。野菜を分けていただける方歓迎です。',
    kind: 'NEED',
    prefecture: '東京都',
    wallet: 'tokyo-kodomo',
  },
  {
    area: '42.99,144.38',
    at: at('2026-11-21T07:30:00'),
    body: '釧路は今朝マイナス 8 度。福祉避難所のストーブ点検と燃料補充を済ませました。',
    kind: 'INFO',
    prefecture: '北海道',
    wallet: 'hokkaido-winter',
  },
  {
    area: '34.69,135.20',
    at: at('2026-11-21T12:15:00'),
    body: '神戸の防災訓練でオフライン決済と安否登録のテストを行いました。圏外でも署名できました。',
    kind: 'SAFE',
    prefecture: '兵庫県',
    wallet: 'aiko',
  },
  {
    area: '26.21,127.68',
    at: at('2026-11-21T15:00:00'),
    body: '那覇港の備蓄拠点で非常食のローリングストック入れ替え作業を手伝える方、来週募集中です。',
    kind: 'OFFER',
    prefecture: '沖縄県',
    wallet: 'ren',
  },
  {
    area: '32.30,130.50',
    at: at('2026-11-21T17:30:00'),
    body: '芦北町の仮設シャワーが小学校の校庭に設置されました。19 時まで利用できます。',
    kind: 'INFO',
    prefecture: '熊本県',
    wallet: 'yuta',
  },
  {
    area: '33.04,133.06',
    at: at('2026-11-21T18:10:00'),
    body: '黒潮町の避難タワー第 3 号で住民点検を実施。水と毛布の残量に問題なしです。',
    kind: 'SAFE',
    prefecture: '高知県',
    wallet: 'kenji',
  },
];

// The same signed reports the deployed app gets, each signed here by its own local wallet.
export const anpiReports: Array<{ at: number; note: string; status: AnpiStatus; wallet: string }> =
  SEED_ANPI.map((report) => ({ ...report, at: at(report.at) }));

// Resident reports filled in by drizzle-seed (deterministic with ANPI_SEED); each is signed by its own wallet.
export const ANPI_SEED = 2026;
export const RESIDENTS = 80;

export const residentWallet = (index: number) => `resident-${index + 1}`;

export const residentNotes = [
  '',
  '自宅にいます。けがはありません',
  '避難所にいます',
  '親戚の家に身を寄せています',
  '車中泊をしています',
  '薬が足りません',
  '水が出ません',
  '家が傾いて入れません',
  'ペットと一緒に避難しています',
  '足をけがしました',
  '小学校の体育館で家族と合流しました',
  '停電していますが蓄電池でしのいでいます',
  '高齢の祖父母と自宅待機中です。食料は 2 日分あります',
  '携帯の電波が弱いですが無事です',
  '毛布と防寒着が足りていません',
  '近所の人と公民館に集まっています',
];

export const residentWindow = { from: at('2026-11-18T17:30:00'), to: at('2026-11-21T23:00:00') };

// drizzle-seed writes exactly DRILL_POSTS geolocated posts in each zone (deterministic with DRILL_SEED) for /board and
// /map. Bodies say 【デモ】: the earthquake is a scenario, not news. Their drill-* signers hold no residence credential,
// so /relief's resident report count leaves them out.
export const DRILL_SEED = 1210;

export const DRILL_POSTS = new Map([
  ['chiyoda-marunouchi', 2],
  ['edogawa-hirai', 8],
  ['koto-toyosu', 12],
  ['sumida-kyojima', 18],
  ['taito-asakusa', 14],
]);

export const drillWallet = (zoneId: string, index: number) => `drill-${zoneId}-${index + 1}`;

export const drillNotes = [
  '【デモ】木造住宅が倒壊し、路地がふさがっています',
  '【デモ】断水しています。給水車の場所を知りたいです',
  '【デモ】停電中です。高齢の母と自宅にいます',
  '【デモ】近くで火災が出ています。風が強く広がりそうです',
  '【デモ】小学校の体育館に避難しました。毛布が足りません',
  '【デモ】家族全員無事です',
  '【デモ】エレベーターが止まり、高層階から降りられない人がいます',
  '【デモ】携帯の電波が弱く、つながりにくいです',
  '【デモ】液状化で道路が波打っています。車は通れません',
  '【デモ】薬が切れそうです。近くで開いている薬局はありますか',
  '【デモ】一人暮らしのお年寄りの安否を確認しています',
  '【デモ】外国語の案内が必要な人が避難所にいます',
  // Added so the board shows damage posts of every severity: synthetic text.
  '【デモ】倒壊した家の下敷きになっている人がいます。けが人が複数います',
  '【デモ】ビルの火災が隣の建物に燃え広がっています。避難が必要です',
  '【デモ】川沿いが浸水し、床上まで水が来ています',
  '【デモ】壁に小さなひびが入りましたが、家は無事で暮らせます',
  '【デモ】ガスの臭いがします。ガスが止まっています',
  '【デモ】橋が崩れて通れません。迂回路もふさがっています',
];

export const drillWindow = { from: at('2026-11-25T10:00:00'), to: at('2026-11-26T18:00:00') };

const drillWallets = DISASTER_ZONES.flatMap((zone) =>
  Array.from({ length: DRILL_POSTS.get(zone.id) ?? 0 }, (_, index) => drillWallet(zone.id, index)),
);

// Only the people are funded from the faucet: a drip into a box would count as a gift. A box's account is created by
// its first gift (at least the 1 XRP base reserve), so SONAE boxes get one before they are an escrow's destination.
export const donations: Array<{ drops: bigint; from: string; memo: string; to: string }> = [
  { drops: 25_000_000n, from: 'kenji', memo: 'がんばれ、天草', to: 'amakusa-meals' },
  { drops: 10_000_000n, from: 'mei', memo: 'ボランティア仲間より', to: 'amakusa-meals' },
  { drops: 2_000_000n, from: 'haruka', memo: 'ありがとう', to: 'amakusa-meals' },
  { drops: 8_000_000n, from: 'yuta', memo: '温かい食事を届けてください', to: 'amakusa-meals' },
  { drops: 15_000_000n, from: 'mei', memo: '屋根が守れますように', to: 'ashikita-roofs' },
  { drops: 6_000_000n, from: 'daiki', memo: 'ブルーシート代に', to: 'ashikita-roofs' },
  { drops: 20_000_000n, from: 'kenji', memo: '寒さに気をつけて', to: 'niigata-kerosene' },
  { drops: 5_000_000n, from: 'sato', memo: '集落のみんなへ', to: 'niigata-kerosene' },
  {
    drops: 12_000_000n,
    from: 'ren',
    memo: '灯油の配送ありがとうございます',
    to: 'niigata-kerosene',
  },
  { drops: 5_000_000n, from: 'mei', memo: 'お茶会に', to: 'noto-mimamori' },
  { drops: 7_000_000n, from: 'aiko', memo: '珠洲のみなさんへ', to: 'noto-water' },
  { drops: 10_000_000n, from: 'kenji', memo: '冬休みもよろしく', to: 'tokyo-kodomo' },
  { drops: 8_000_000n, from: 'aiko', memo: '子どもたちのごはんに', to: 'osaka-foodbank' },
  { drops: 15_000_000n, from: 'haruka', memo: 'お米代にしてください', to: 'osaka-foodbank' },
  { drops: 6_000_000n, from: 'mei', memo: '年末年始の特別便に', to: 'osaka-foodbank' },
  { drops: 12_000_000n, from: 'yuta', memo: '沿岸の防災倉庫へ', to: 'miyagi-shelter' },
  { drops: 9_000_000n, from: 'yuta', memo: '冬の停電対策に', to: 'hokkaido-winter' },
  { drops: 5_000_000n, from: 'ren', memo: '釧路のみなさんへ', to: 'hokkaido-winter' },
  { drops: 2_000_000n, from: 'kenji', memo: '熊本の備えに', to: 'kumamoto-sonae' },
  { drops: 2_000_000n, from: 'mei', memo: '静岡の備えに', to: 'shizuoka-sonae' },
  { drops: 2_000_000n, from: 'ren', memo: '高知の備えに', to: 'kochi-sonae' },
  { drops: 2_000_000n, from: 'aiko', memo: '沖縄の備えに', to: 'okinawa-typhoon' },
  { drops: 2_000_000n, from: 'daiki', memo: '神戸の備えに', to: 'hyogo-sonae' },
  { drops: 2_000_000n, from: 'sato', memo: '新潟の備えに', to: 'niigata-sonae' },
];

export const escrows: Array<{ drops: bigint; from: string; to: string }> = [
  { drops: 15_000_000n, from: 'kenji', to: 'kumamoto-sonae' },
  { drops: 10_000_000n, from: 'mei', to: 'shizuoka-sonae' },
  { drops: 8_000_000n, from: 'ren', to: 'kochi-sonae' },
  { drops: 10_000_000n, from: 'aiko', to: 'okinawa-typhoon' },
  { drops: 12_000_000n, from: 'daiki', to: 'hyogo-sonae' },
  { drops: 6_000_000n, from: 'sato', to: 'niigata-sonae' },
];

// Sent last: the box pays its listed payee, whose account this payment creates.
export const payout = {
  drops: 12_000_000n,
  from: 'amakusa-meals',
  memo: '11/20 夕食 120 食分',
  to: 'shop-amakusa',
};

export const sonaeIds = campaigns.flatMap(({ id, kind }) => (kind === 'SONAE' ? [id] : []));

export const walletNames = [
  ...campaigns.map(({ id }) => id),
  ...people,
  ...payees,
  ...Array.from({ length: RESIDENTS }, (_, index) => residentWallet(index)),
  ...drillWallets,
];

// Written straight into rlusd_flow / campaign_ledger: the hashes are on no ledger, and the indexer cron
// (crons/ledger.ts) replaces them with what the testnet account really holds.
export const rlusdDemo = {
  box: 'ashikita-roofs',
  gifts: [
    {
      from: 'haruka',
      message: 'RLUSD demo gift (synthetic)',
      micro: 12_345_000,
      time: '2026-12-07T10:00:00',
    },
    { from: 'kenji', message: null, micro: 2_500_000, time: '2026-12-08T15:30:00' },
    {
      from: 'mei',
      message: 'RLUSD demo gift (synthetic)',
      micro: 100_000,
      time: '2026-12-09T08:15:00',
    },
  ],
  // Obviously not real: 64 hex digits that spell DEC0DE and count.
  hash: (index: number) => `DEC0DE${String(index + 1).padStart(58, '0')}`,
};
