import type { Prefecture } from '../lib/prefectures.ts';
import type { PostKind } from '../social/post.ts';
import type { AnpiStatus } from '../xrpl/anpi.ts';

// Synthetic rows for the deployed testnet app (src/demo/prodSeed.ts); no real person, address or shop. Kept apart
// from db/demo/data.ts, which holds dev passwords and must not reach the Worker bundle.

const jst = (time: string) => new Date(`${time}+09:00`);

export const SEED_OWNERS = [
  { id: 'prod-seed-organizer', name: '天草たすけあいネット', username: 'organizer' },
  { id: 'prod-seed-organizer2', name: 'ゆきぐに灯油便', username: 'organizer2' },
] as const;

type Owner = (typeof SEED_OWNERS)[number]['username'];

export type SeedBox = {
  createdAt: Date;
  deadline: Date | null;
  description: string;
  goalXrp: number;
  id: string;
  kind: 'RELIEF' | 'SONAE';
  lat: number;
  lng: number;
  owner: Owner;
  /** The shop this box vouches for (ECO_SHOP) and pays; its wallet name is `shop`. */
  payee: { label: string; shop: string } | null;
  place: string;
  prefecture: Prefecture;
  beneficiary: string;
  title: string;
  /**
   * `cites`: the wallet name the box paid. The report then names that payment's hash and is signed by the box's key,
   * like a report posted from the box page.
   */
  updates: Array<{ at: Date; body: string; cites?: string }>;
};

export const SEED_BOXES: ReadonlyArray<SeedBox> = [
  {
    createdAt: jst('2026-12-05T07:00:00'),
    deadline: jst('2027-01-31T23:59:00'),
    description:
      '11 月 19 日の天草・芦北地方の地震 (最大震度 5 弱) で、上天草市の体育館に約 120 人が避難しています。台所が使えないため、地元の弁当店に夕食を頼み、その代金をこの募金箱から直接払います。支払いは全部、出金の一覧に載ります。',
    goalXrp: 3000,
    id: 'amakusa-meals',
    kind: 'RELIEF',
    lat: 32.588,
    lng: 130.428,
    owner: 'organizer',
    payee: { label: '大矢野の弁当店 (夕食の仕出し)', shop: 'shop-amakusa' },
    place: '上天草市 大矢野総合体育館',
    prefecture: '熊本県',
    beneficiary: '避難所の夕食 (1 食 500 円相当) と飲み水',
    title: '天草・芦北の地震 避難所に温かい夕食を',
    updates: [
      {
        at: jst('2026-12-05T20:00:00'),
        body: '今夜から体育館で夕食の配布を始めました。アレルギーのある方は受付で伝えてください。',
      },
      {
        at: jst('2026-12-06T19:30:00'),
        body: '11 月 20 日の夕食 120 食分を大矢野の弁当店に支払いました。出金の一覧の「大矢野の弁当店」の行がその支払いです。',
        cites: 'shop-amakusa',
      },
      {
        at: jst('2026-12-09T18:00:00'),
        body: '大矢野の弁当店で使える夕食券 (1 枚 1 XRP) を 4 枚出すため、専用の発行口座に 6 XRP を移しました。出金の一覧の発行口座への行がその移動です。',
        cites: 'voucher-amakusa',
      },
    ],
  },
  {
    createdAt: jst('2026-12-05T12:00:00'),
    deadline: jst('2027-02-28T23:59:00'),
    description:
      '11 月 21 日に新潟県へレベル 4 の土砂災害の警報が出て、魚沼市の山あいの集落へ続く道が土砂で塞がれました。道が開くまで、灯油と毛布を徒歩で運びます。',
    goalXrp: 2000,
    id: 'niigata-kerosene',
    kind: 'RELIEF',
    lat: 37.23,
    lng: 138.963,
    owner: 'organizer2',
    payee: { label: '魚沼の燃料店', shop: 'fuel-niigata' },
    place: '魚沼市 山あいの集落 (12 世帯)',
    prefecture: '新潟県',
    beneficiary: '灯油 18 L 缶と毛布の購入、徒歩での運搬',
    title: '土砂で孤立した集落に灯油と毛布を',
    updates: [
      {
        at: jst('2026-12-05T23:30:00'),
        body: '今夜、灯油 10 缶を背負って集落に届けました。次は毛布を運びます。',
      },
    ],
  },
  {
    createdAt: jst('2026-12-05T10:00:00'),
    deadline: jst('2027-02-28T23:59:00'),
    description:
      '珠洲市の仮設住宅団地で、高齢世帯を中心に飲料水と生活用水の配達を続けています。冬場の凍結対策と給水タンクの補充費用を集めています。',
    goalXrp: 2200,
    id: 'noto-water',
    kind: 'RELIEF',
    lat: 37.436,
    lng: 137.26,
    owner: 'organizer2',
    payee: { label: '奥能登給水サポート', shop: 'water-suzu' },
    place: '珠洲市 仮設住宅団地',
    prefecture: '石川県',
    beneficiary: '飲料水 2L×6本入り 300 ケースと凍結防止資材',
    title: '珠洲の仮設住宅へ飲料水と冬支度を届ける',
    updates: [
      {
        at: jst('2026-12-06T14:00:00'),
        body: '第 1 便として 120 ケースを配布しました。高齢世帯には玄関先まで運んでいます。',
      },
    ],
  },
  {
    createdAt: jst('2026-12-01T12:00:00'),
    deadline: jst('2027-03-31T23:59:00'),
    description:
      '週に 2 回、町会会館で子ども食堂を開いています。冬休みは毎日開けたいので、食材費を集めています。',
    goalXrp: 1200,
    id: 'tokyo-kodomo',
    kind: 'RELIEF',
    lat: 35.775,
    lng: 139.804,
    owner: 'organizer2',
    payee: null,
    place: '足立区 町会会館',
    prefecture: '東京都',
    beneficiary: '子ども 40 人分の夕食の食材',
    title: '子ども食堂の冬休みのごはん',
    updates: [],
  },
  {
    createdAt: jst('2026-12-03T09:00:00'),
    deadline: null,
    description:
      '熊本県で震度 6 弱以上の地震が起きたら、最初の 3 日間の水と食料に使います。それまでは寄付者自身が台帳に預けたままで、xrpeco も主催者も動かせません。1 年たっても地震がなければ、寄付者が取り戻せます。',
    goalXrp: 5000,
    id: 'kumamoto-sonae',
    kind: 'SONAE',
    lat: 32.803,
    lng: 130.708,
    owner: 'organizer',
    payee: null,
    place: '熊本市 (県内の避難所に配分)',
    prefecture: '熊本県',
    beneficiary: '発災から 3 日間の水と食料',
    title: '熊本の次の大地震に備える',
    updates: [],
  },
  {
    createdAt: jst('2026-12-03T15:00:00'),
    deadline: jst('2026-12-06T23:59:00'),
    description:
      '新潟県で震度 6 弱以上の地震が起きたら、長岡市の福祉避難所 3 か所に灯油と毛布を運びます。備えの受け付けは 12 月 6 日で締め切りました。それまでの備えは、寄付者自身が台帳に預けたままで、xrpeco も主催者も動かせません。',
    goalXrp: 2500,
    id: 'niigata-sonae',
    kind: 'SONAE',
    lat: 37.446,
    lng: 138.851,
    owner: 'organizer2',
    payee: null,
    place: '長岡市 福祉避難所',
    prefecture: '新潟県',
    beneficiary: '福祉避難所の灯油と毛布',
    title: '新潟の冬の災害に備える (受け付け終了)',
    updates: [
      {
        at: jst('2026-12-07T10:00:00'),
        body: '12 月 6 日の締め切りまでに預けていただいた備えは確定しました。ありがとうございました。使い道を報告すると、この箱が xrpeco の検証用口座からお礼の千羽鶴 (台帳の資格) を受け取ります。その記録は、このページの「お礼の千羽鶴」で誰でも確かめられます。',
      },
    ],
  },
  {
    createdAt: jst('2026-12-02T10:00:00'),
    deadline: jst('2027-03-31T23:59:00'),
    description:
      '大阪市内のひとり親家庭 80 世帯へ、月に 2 回お米と日用品を届けるフードパントリーを運営しています。年末年始の特別便の食材費を募っています。',
    goalXrp: 1800,
    id: 'osaka-foodbank',
    kind: 'RELIEF',
    lat: 34.693,
    lng: 135.502,
    owner: 'organizer2',
    payee: { label: 'なにわ青果・米穀卸', shop: 'food-osaka' },
    place: '大阪市 生野区 コミュニティセンター',
    prefecture: '大阪府',
    beneficiary: 'お米 400 kg とレトルト食品・日用品セット',
    title: '大阪フードパントリー 年末年始の食材便',
    updates: [
      {
        at: jst('2026-12-05T17:00:00'),
        body: '12 月前半の定期配布を完了しました。次回は冬休み前の 12 月中旬を予定しています。',
      },
      {
        at: jst('2026-12-09T15:00:00'),
        body: '12 月の特別便のお米 100 kg 分を、なにわ青果・米穀卸に支払いました。出金の一覧の「なにわ青果・米穀卸」の行がその支払いです。',
        cites: 'food-osaka',
      },
    ],
  },
  {
    createdAt: jst('2026-12-04T13:00:00'),
    deadline: jst('2027-02-20T23:59:00'),
    description:
      '氷点下 15 度を下回る道東の冬に停電が起きると命に関わります。福祉避難所に石油ストーブと防寒寝袋、簡易発電機を備えます。',
    goalXrp: 2800,
    id: 'hokkaido-winter',
    kind: 'RELIEF',
    lat: 42.99,
    lng: 144.381,
    owner: 'organizer',
    payee: null,
    place: '釧路市 福祉避難所 3 か所',
    prefecture: '北海道',
    beneficiary: '反射式石油ストーブ 10 台と冬用寝袋 60 枚',
    title: '厳冬期の停電に備える 釧路の福祉避難所',
    updates: [],
  },
  {
    createdAt: jst('2026-12-04T09:00:00'),
    deadline: null,
    description:
      '南海トラフの地震で静岡県に震度 6 弱以上が出たら、焼津の津波避難ビルに毛布と簡易トイレを運びます。',
    goalXrp: 4000,
    id: 'shizuoka-sonae',
    kind: 'SONAE',
    lat: 34.867,
    lng: 138.324,
    owner: 'organizer',
    payee: null,
    place: '焼津市 沿岸の津波避難ビル',
    prefecture: '静岡県',
    beneficiary: '毛布と簡易トイレ',
    title: '南海トラフに備える 静岡の沿岸',
    updates: [],
  },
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
    payee: null,
    place: '石巻市 渡波地区 自主防災倉庫',
    prefecture: '宮城県',
    beneficiary: 'ポータブル電源 6 台とソーラーパネル 6 枚',
    title: '沿岸の防災倉庫に非常用ソーラー電源を整備',
    updates: [],
  },
];

// Wallet names; the server derives each key from RELIEF_DEMO_SEED. Only these hold a faucet drip: one into a box
// would count as a gift.
export const SEED_DONORS = ['kenji', 'mei', 'haruka', 'yuta', 'sato', 'ren', 'aiko'] as const;

// The one box that also takes RLUSD, so a visitor holding none can try paying XRP and delivering RLUSD.
export const SEED_RLUSD_BOX = 'noto-water';

// The first gift to a box creates its account, so each box's gifts are sent before its pledges.
export const SEED_GIFTS: ReadonlyArray<{ drops: bigint; from: string; memo: string; to: string }> =
  [
    { drops: 25_000_000n, from: 'kenji', memo: 'がんばれ、天草', to: 'amakusa-meals' },
    { drops: 10_000_000n, from: 'mei', memo: 'ボランティア仲間より', to: 'amakusa-meals' },
    { drops: 2_000_000n, from: 'haruka', memo: 'ありがとう', to: 'amakusa-meals' },
    { drops: 8_000_000n, from: 'yuta', memo: '温かい食事を届けてください', to: 'amakusa-meals' },
    { drops: 20_000_000n, from: 'kenji', memo: '寒さに気をつけて', to: 'niigata-kerosene' },
    { drops: 5_000_000n, from: 'sato', memo: '集落のみんなへ', to: 'niigata-kerosene' },
    {
      drops: 12_000_000n,
      from: 'ren',
      memo: '灯油の配送ありがとうございます',
      to: 'niigata-kerosene',
    },
    { drops: 7_000_000n, from: 'aiko', memo: '珠洲のみなさんへ', to: 'noto-water' },
    { drops: 10_000_000n, from: 'kenji', memo: '冬休みもよろしく', to: 'tokyo-kodomo' },
    { drops: 2_000_000n, from: 'kenji', memo: '熊本の備えに', to: 'kumamoto-sonae' },
    { drops: 2_000_000n, from: 'sato', memo: '新潟の備えに', to: 'niigata-sonae' },
    { drops: 8_000_000n, from: 'aiko', memo: '子どもたちのごはんに', to: 'osaka-foodbank' },
    { drops: 15_000_000n, from: 'haruka', memo: 'お米代にしてください', to: 'osaka-foodbank' },
    { drops: 6_000_000n, from: 'mei', memo: '年末年始の特別便に', to: 'osaka-foodbank' },
    { drops: 9_000_000n, from: 'yuta', memo: '冬の停電対策に', to: 'hokkaido-winter' },
    { drops: 5_000_000n, from: 'ren', memo: '釧路のみなさんへ', to: 'hokkaido-winter' },
    { drops: 2_000_000n, from: 'mei', memo: '静岡の備えに', to: 'shizuoka-sonae' },
    { drops: 12_000_000n, from: 'yuta', memo: '沿岸の防災倉庫へ', to: 'miyagi-shelter' },
    { drops: 4_000_000n, from: 'haruka', memo: '石巻のみなさんへ', to: 'miyagi-shelter' },
  ];

export const SEED_PLEDGES: ReadonlyArray<{ drops: bigint; from: string; to: string }> = [
  { drops: 15_000_000n, from: 'kenji', to: 'kumamoto-sonae' },
  { drops: 6_000_000n, from: 'sato', to: 'niigata-sonae' },
  { drops: 10_000_000n, from: 'mei', to: 'shizuoka-sonae' },
];

// Each is sent right after its box vouches for the shop, so it goes once.
export const SEED_PAYOUTS: ReadonlyArray<{
  drops: bigint;
  from: string;
  memo: string;
  to: string;
}> = [
  { drops: 12_000_000n, from: 'amakusa-meals', memo: '11/20 夕食 120 食分', to: 'shop-amakusa' },
  {
    drops: 10_000_000n,
    from: 'osaka-foodbank',
    memo: '12 月特別便 お米 100 kg',
    to: 'food-osaka',
  },
];

// A voucher program on its own issuer account, funded by the box with a `voucher-fund` memo, so /c/amakusa-meals
// and /vouchers show a box voucher. Its issuer is opened by that funding, not by the faucet.
export const SEED_VOUCHER = {
  box: 'amakusa-meals',
  count: 4n,
  expires: jst('2027-01-31T23:59:00'),
  faceDrops: 1_000_000n,
  fundDrops: 6_000_000n,
  issuer: 'voucher-amakusa',
  title: '大矢野の夕食',
};

// Signed by each wallet's own key, so /anpi/<address> and the MCP read_safety_report verify them. No account is needed.
export const SEED_ANPI: ReadonlyArray<{
  at: string;
  note: string;
  status: AnpiStatus;
  wallet: string;
}> = [
  {
    at: '2026-11-18T21:05:00',
    note: '大矢野の体育館にいます。家族全員無事',
    status: 'EVACUATED',
    wallet: 'haruka',
  },
  {
    at: '2026-11-21T20:20:00',
    note: '集落の公民館にいます。灯油が足りません',
    status: 'NEED_HELP',
    wallet: 'sato',
  },
  { at: '2026-11-18T18:00:00', note: '福岡は揺れが小さく無事です', status: 'SAFE', wallet: 'mei' },
  {
    at: '2026-11-19T08:15:00',
    note: '東京の自宅にいます。家族とも連絡つきました',
    status: 'SAFE',
    wallet: 'kenji',
  },
  {
    at: '2026-11-19T10:30:00',
    note: '上天草の小学校へ避難しました。水と充電は確保できています',
    status: 'EVACUATED',
    wallet: 'yuta',
  },
  {
    at: '2026-11-21T10:45:00',
    note: '大矢野の避難所にいます。乳児用の液体ミルクとおむつが必要です',
    status: 'NEED_HELP',
    wallet: 'aiko',
  },
  {
    at: '2026-11-20T14:00:00',
    note: '熊本市内の自宅は無事です。物資の運搬に出られます',
    status: 'SAFE',
    wallet: 'daiki',
  },
  {
    at: '2026-11-21T13:10:00',
    note: '魚沼の親戚宅に身を寄せています。道路の復旧待ちです',
    status: 'EVACUATED',
    wallet: 'ren',
  },
  {
    at: '2026-11-20T19:00:00',
    note: '天草の炊き出し拠点は問題なく稼働しています',
    status: 'SAFE',
    wallet: 'amakusa-meals',
  },
  {
    at: '2026-11-21T22:00:00',
    note: '新潟・十日町方面の配送チーム全員無事に帰還しました',
    status: 'SAFE',
    wallet: 'niigata-kerosene',
  },
];

type SeedPostInput = {
  area: string;
  at: string;
  body: string;
  kind: PostKind;
  prefecture: Prefecture;
};

// Away from the /relief drill zones on purpose: their report counts come from drillNotes (db/demo/data.ts), and these
// posts must not change them. Wording differs from drillNotes too.
export const SEED_POSTS: ReadonlyArray<SeedPostInput> = [
  {
    area: '32.59,130.43',
    at: '2026-11-25T09:10:00',
    body: '【デモ】大矢野で古い木造の倉庫が倒れ、隣の家の壁が崩れました。中に人はいません。',
    kind: 'NEED',
    prefecture: '熊本県',
  },
  {
    area: '32.30,130.50',
    at: '2026-11-25T09:40:00',
    body: '【デモ】芦北町の佐敷川沿いで道路にひびが入っています。車は迂回してください。',
    kind: 'INFO',
    prefecture: '熊本県',
  },
  {
    area: '32.80,130.71',
    at: '2026-11-25T10:15:00',
    body: '【デモ】熊本市内から給水用のポリタンク 20 個を持って行けます。',
    kind: 'OFFER',
    prefecture: '熊本県',
  },
  {
    area: '37.23,138.96',
    at: '2026-11-25T11:00:00',
    body: '【デモ】土砂で集落への道が塞がれました。12 世帯が孤立し、灯油が残りわずかです。',
    kind: 'NEED',
    prefecture: '新潟県',
  },
  {
    area: '37.45,138.85',
    at: '2026-11-25T12:20:00',
    body: '【デモ】長岡の福祉避難所で停電が続いています。発電機 1 台で暖房を回しています。',
    kind: 'INFO',
    prefecture: '新潟県',
  },
  {
    area: '37.44,137.26',
    at: '2026-11-25T13:05:00',
    body: '【デモ】珠洲の仮設団地で水道管が凍って破裂し、断水しています。',
    kind: 'NEED',
    prefecture: '石川県',
  },
  {
    area: '37.39,136.90',
    at: '2026-11-25T14:30:00',
    body: '【デモ】輪島の集会所に避難した 23 人、全員の無事を確認しました。',
    kind: 'SAFE',
    prefecture: '石川県',
  },
  {
    area: '38.43,141.30',
    at: '2026-11-25T15:45:00',
    body: '【デモ】石巻・渡波で高潮により沿岸の道路が冠水しています。徒歩でも近づかないでください。',
    kind: 'INFO',
    prefecture: '宮城県',
  },
  {
    area: '42.99,144.38',
    at: '2026-11-25T17:00:00',
    body: '【デモ】釧路で停電が 10 時間続いています。高齢者の家でストーブの燃料が足りません。',
    kind: 'NEED',
    prefecture: '北海道',
  },
  {
    area: '34.87,138.32',
    at: '2026-11-25T18:20:00',
    body: '【デモ】焼津の沿岸に津波警報。避難ビル 3 か所を開けました。',
    kind: 'INFO',
    prefecture: '静岡県',
  },
  {
    area: '33.04,133.06',
    at: '2026-11-25T19:10:00',
    body: '【デモ】黒潮町の避難タワーに避難した住民 40 人は全員無事です。',
    kind: 'SAFE',
    prefecture: '高知県',
  },
  {
    area: '34.69,135.50',
    at: '2026-11-26T08:30:00',
    body: '【デモ】生野区のコミュニティセンターでお米と飲み水を配れます。取りに来られない方は連絡を。',
    kind: 'OFFER',
    prefecture: '大阪府',
  },
  {
    area: '34.69,135.20',
    at: '2026-11-26T09:15:00',
    body: '【デモ】神戸・長田区で家屋の一部が倒壊し、1 人が足をけがしています。救急の到着待ちです。',
    kind: 'NEED',
    prefecture: '兵庫県',
  },
  {
    area: '35.66,139.32',
    at: '2026-11-26T10:00:00',
    body: '【デモ】八王子の山沿いで倒木が道をふさいでいます。通れるのは歩行者だけです。',
    kind: 'INFO',
    prefecture: '東京都',
  },
  {
    area: '26.21,127.68',
    at: '2026-11-26T11:40:00',
    body: '【デモ】離島行きの船が止まり、島の診療所で常備薬が足りなくなりそうです。',
    kind: 'NEED',
    prefecture: '沖縄県',
  },
  {
    area: '33.59,130.40',
    at: '2026-11-26T13:00:00',
    body: '【デモ】福岡から週末に熊本へ行けます。がれきの片付けを手伝えます。',
    kind: 'OFFER',
    prefecture: '福岡県',
  },
  {
    area: '34.40,132.46',
    at: '2026-11-26T14:25:00',
    body: '【デモ】大雨で裏山が崩れ、住宅 2 棟に土砂が流れ込みました。住民は避難済みです。',
    kind: 'NEED',
    prefecture: '広島県',
  },
  {
    area: '39.27,141.88',
    at: '2026-11-26T15:10:00',
    body: '【デモ】釜石の避難所で携帯の充電ができます。発電機 2 台を回しています。',
    kind: 'OFFER',
    prefecture: '岩手県',
  },
  {
    area: '36.65,138.19',
    at: '2026-11-26T16:00:00',
    body: '【デモ】千曲川沿いの住宅で床上まで水が入りました。泥出しの人手が足りません。',
    kind: 'NEED',
    prefecture: '長野県',
  },
  {
    area: '35.17,136.91',
    at: '2026-11-26T16:40:00',
    body: '【デモ】名古屋から毛布 50 枚と簡易トイレを送れます。届け先を教えてください。',
    kind: 'OFFER',
    prefecture: '愛知県',
  },
  {
    area: '34.99,139.87',
    at: '2026-11-26T17:30:00',
    body: '【デモ】館山の公民館に避難した 15 人は全員無事です。停電は続いています。',
    kind: 'SAFE',
    prefecture: '千葉県',
  },
  {
    area: '31.58,130.55',
    at: '2026-11-26T18:15:00',
    body: '【デモ】桜島の噴火で市内に灰が積もっています。外ではマスクを。車はゆっくり走ってください。',
    kind: 'INFO',
    prefecture: '鹿児島県',
  },
];
