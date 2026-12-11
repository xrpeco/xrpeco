/* eslint-disable no-console -- a command-line tool whose output is the report */
// Turns the takes of tools/demo/tx-videos.ts into the README's transaction GIFs:
//   1. checks every transaction of every take on the testnet again (validated, same type, same result),
//   2. writes docs/media/tx/<flow>.gif from <out>/<flow>.mp4, under 1 MiB (jj refuses larger new files),
//   3. rewrites the part of README.md and README-ja.md between `<!-- tx-gifs:start -->` and `<!-- tx-gifs:end -->`.
//
//   vpx tools/demo/tx-gifs.ts [--out tools/demo/out/tx] [--force]
//
// A GIF newer than its take is kept unless --force. The flows, their order and their labels are FLOWS below; a new
// flow in tx-videos.ts shows in the README only once it is added here.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { parseArgs } from 'node:util';
import type { Proof } from './tx-flows/studio.ts';

const { values: args } = parseArgs({
  options: {
    force: { default: false, type: 'boolean' },
    out: { default: 'tools/demo/out/tx', type: 'string' },
  },
});

type Text = { en: string; ja: string };
type Lang = keyof Text;

const FLOWS: Array<{ area: Text; flows: Array<{ label: Text; name: string; note?: Text }> }> = [
  {
    area: { en: 'Giving', ja: 'ギフト' },
    flows: [
      {
        label: {
          en: 'Faucet, then an XRP gift to a box',
          ja: 'faucet のあと、募金箱へ XRP を寄付',
        },
        name: 'donate-xrp',
      },
      {
        label: { en: 'One basket gift to two boxes', ja: '2 つの箱へまとめて寄付' },
        name: 'give-batch',
      },
      {
        label: { en: 'Collect and update a stamp NFT', ja: '判子 NFT を受け取り、更新' },
        name: 'hanko',
      },
    ],
  },
  {
    area: { en: 'Pledges and sponsors', ja: '備えとスポンサー' },
    flows: [
      { label: { en: 'Pledge to a SONAE box', ja: '備え募金を預ける' }, name: 'sonae-pledge' },
      {
        label: {
          en: 'Release and collect a SONAE box (testnet drill)',
          ja: '備え募金の解放と回収 (testnet の訓練)',
        },
        name: 'sonae-release',
      },
      {
        label: {
          en: 'Matching gift: lock units, then release the oldest open one',
          ja: 'マッチング寄付: 口を預け、最も古い 1 口を解放',
        },
        name: 'match',
      },
    ],
  },
  {
    area: { en: 'Box owner', ja: '募金箱の主催者' },
    flows: [
      { label: { en: 'Box domain and DID', ja: '箱のドメインと DID' }, name: 'box-domain-did' },
      {
        label: { en: 'Open RLUSD on a box', ja: '箱で RLUSD を受け取れるようにする' },
        name: 'box-rlusd',
      },
      {
        label: {
          en: 'Let staff pay from the box, then revoke',
          ja: 'スタッフに送金を任せ、取り消す',
        },
        name: 'delegate',
      },
      {
        label: {
          en: 'Payout, spending report, thank-you crane',
          ja: '支払い、使い道の報告、お礼の鶴',
        },
        name: 'payout-crane',
      },
    ],
  },
  {
    area: { en: 'Vouchers', ja: '商品券' },
    flows: [
      {
        label: { en: 'Recipient and shop credentials', ja: '受取人と加盟店の資格' },
        name: 'voucher-credentials',
      },
      {
        label: {
          en: 'MPT vouchers: issue with a face value, allow holders, hand out',
          ja: 'MPT の商品券: 額面つきで発行し、保有者を許可して配る',
        },
        name: 'voucher-mpt',
      },
      {
        label: {
          en: 'MPT vouchers: pay a shop, exchange for XRP in one Batch, claw back',
          ja: 'MPT の商品券: 店で使い、1 つの Batch で XRP に換え、回収する',
        },
        name: 'voucher-redeem',
      },
    ],
  },
  {
    area: { en: 'No signal', ja: '圏外' },
    flows: [
      {
        label: { en: 'Pay with a Ticket, relayed by the shop', ja: 'Ticket で払い、店が中継' },
        name: 'offline-pay',
      },
      { label: { en: 'Prepaid payment channel', ja: '前払いチャネル' }, name: 'channel' },
      { label: { en: 'Paper voucher', ja: '紙の商品券' }, name: 'proxy-voucher' },
    ],
  },
  {
    area: { en: 'Disaster relief', ja: '災害救援金' },
    flows: [
      { label: { en: 'Verify residence', ja: '住所の確認' }, name: 'residence' },
      {
        label: {
          en: 'Eligibility credential, 2 of 3 signatures',
          ja: '受給資格の発行 (3 鍵のうち 2 鍵)',
        },
        name: 'relief-credential',
      },
      {
        label: { en: 'Multi-layer RLUSD escrows', ja: '層ごとの RLUSD エスクロー' },
        name: 'relief-escrow',
      },
      {
        label: {
          en: 'Refused claim, then the proxy claim',
          ja: '資格のない請求の拒否と代理人の受け取り',
        },
        name: 'relief-refusal-claim',
      },
      {
        label: {
          en: 'An expired escrow goes back to its donor',
          ja: '期限切れのエスクローが支援団体へ戻る',
        },
        name: 'relief-return',
      },
      {
        label: { en: 'Offline-signed claim with a Ticket', ja: 'Ticket を使った圏外の受け取り' },
        name: 'relief-offline-claim',
        note: {
          en: ' (the relay screen is missing from this take)',
          ja: '（この録画には中継の画面が入っていません）',
        },
      },
    ],
  },
];

const MAX_BYTES = 1024 * 1024;
// Tried in order until the GIF fits: frames per second, palette colours.
const LADDER: Array<[number, number]> = [
  [5, 64],
  [4, 64],
  [4, 48],
  [4, 32],
  [3, 32],
  [3, 24],
];
const NODES = ['https://s.altnet.rippletest.net:51234', 'https://clio.altnet.rippletest.net:51234'];
const START = '<!-- tx-gifs:start -->';
const END = '<!-- tx-gifs:end -->';

type LedgerTx = {
  TransactionType?: string;
  meta?: { TransactionResult?: string };
  validated?: boolean;
};

const ledgerTx = async (hash: string) => {
  for (const url of NODES) {
    const reply = await fetch(url, {
      body: JSON.stringify({ method: 'tx', params: [{ transaction: hash }] }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    }).catch(() => null);
    // SAFETY: rippled answers JSON-RPC with { result }; a missing field reads as unvalidated below.
    const tx = ((await reply?.json().catch(() => null)) as { result?: LedgerTx } | null)?.result;

    if (tx?.validated) {
      return tx;
    }
  }

  return null;
};

const takes = FLOWS.flatMap(({ flows }) => flows).map(({ name }) => {
  const json = `${args.out}/${name}.json`;
  const video = `${args.out}/${name}.mp4`;

  if (!existsSync(json) || !existsSync(video)) {
    throw new Error(`no take for ${name}: film it with tools/demo/tx-videos.ts first`);
  }

  // SAFETY: tx-videos.ts writes { name, proofs, title } with Studio's proofs.
  const { proofs } = JSON.parse(readFileSync(json, 'utf8')) as { proofs: Array<Proof> };
  const seconds = Number(
    execFileSync('ffprobe', [
      '-v',
      'error',
      '-show_entries',
      'format=duration',
      '-of',
      'csv=p=0',
      video,
    ]),
  );

  return { name, proofs, seconds: Math.round(seconds), video };
});

// 1. The ledger, again: a take recorded against a testnet that was since reset would link to nothing.
let mismatches = 0;

for (const { name, proofs } of takes) {
  for (const proof of proofs) {
    const tx = await ledgerTx(proof.hash);
    const result = tx?.meta?.TransactionResult;

    if (!tx || tx.TransactionType !== proof.type || result !== proof.result) {
      mismatches++;
      console.log(
        `MISMATCH ${name} ${proof.hash}: ledger ${tx?.TransactionType ?? 'none'} ${result ?? ''}`,
      );
    }
  }
}

const count = takes.reduce((total, { proofs }) => total + proofs.length, 0);
console.log(`${count} transactions checked on testnet, ${mismatches} mismatches`);

if (mismatches > 0) {
  process.exit(1);
}

// 2. GIFs.
for (const { name, video } of takes) {
  const gif = `docs/media/tx/${name}.gif`;

  if (!args.force && existsSync(gif) && statSync(gif).mtimeMs > statSync(video).mtimeMs) {
    continue;
  }

  const fits = LADDER.find(([fps, colors]) => {
    execFileSync('ffmpeg', [
      '-y',
      '-loglevel',
      'error',
      '-i',
      video,
      '-vf',
      `fps=${fps},scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`,
      gif,
    ]);

    return statSync(gif).size < MAX_BYTES;
  });

  if (!fits) {
    throw new Error(`${gif} stays over 1 MiB at the lowest setting; film a shorter take`);
  }

  console.log(
    `${gif}: ${fits[0]} fps, ${fits[1]} colours, ${Math.round(statSync(gif).size / 1024)} KiB`,
  );
}

// 3. README sections.
const list = (lang: Lang) => (lang === 'en' ? ', ' : '、');

const section = (lang: Lang) =>
  FLOWS.map(({ area, flows }) =>
    [
      `#### ${area[lang]}\n`,
      ...flows.map(({ label, name, note }) => {
        // SAFETY: every flow in FLOWS has a take; the loop above threw otherwise.
        const { proofs, seconds } = takes.find((take) => take.name === name)!;
        const runs: Array<{ count: number; type: string }> = [];

        for (const { type } of proofs) {
          const last = runs.at(-1);

          if (last?.type === type) {
            last.count++;
          } else {
            runs.push({ count: 1, type });
          }
        }

        const types = runs.map(
          ({ count, type }) => `<code>${type}</code>${count > 1 ? ` ×${count}` : ''}`,
        );
        const links = proofs.map(
          ({ hash, result, type }) =>
            `[\`${type}\`](https://testnet.xrpl.org/transactions/${hash})${result === 'tesSUCCESS' ? '' : ` (${result})`}`,
        );
        const length = lang === 'en' ? `${seconds} s` : `${seconds} 秒`;

        return [
          '<details>',
          `<summary><b>${label[lang]}</b>: ${types.join(list(lang))} (${length})${note?.[lang] ?? ''}</summary>`,
          '',
          `![${label[lang]}](docs/media/tx/${name}.gif)`,
          '',
          `${lang === 'en' ? 'Transactions: ' : '取引: '}${links.join(list(lang))}`,
          '',
          '</details>\n',
        ].join('\n');
      }),
    ].join('\n'),
  ).join('\n');

for (const [file, lang] of [
  ['README.md', 'en'],
  ['README-ja.md', 'ja'],
] as const) {
  const text = readFileSync(file, 'utf8');
  const start = text.indexOf(START);
  const end = text.indexOf(END);

  if (start < 0 || end < start) {
    throw new Error(`${file} has no ${START} … ${END} block`);
  }

  writeFileSync(
    file,
    `${text.slice(0, start + START.length)}\n\n${section(lang)}${text.slice(end)}`,
  );
  console.log(`${file}: ${takes.length} flows`);
}
