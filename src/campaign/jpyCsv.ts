import * as v from 'valibot';
import { fetch as fetchRoute } from 'void/client';
import type { Flow } from '../xrpl/ledger.ts';
import { formatXrp } from '../xrpl/network.ts';
import { formatMicro, type RlusdFlow } from '../xrpl/rlusd.ts';
import { cell, escapeCsvFormula } from './stats.ts';

const JST_OFFSET_MS = 9 * 3_600_000;
const DAY_MS = 86_400_000;

export type JpyRate = {
  /** The JST day the rate belongs to. */
  basis: string;
  rate: number;
  source: string;
};

export type JpyRow = {
  amount: string;
  closedAt: number;
  currency: 'XRP' | 'RLUSD';
  flow: Flow | RlusdFlow;
  /** The amount as a number, for the yen value only: the CSV prints `amount`. */
  units: number;
};

const jstIso = (ms: number) => new Date(ms + JST_OFFSET_MS).toISOString();
export const jstDate = (ms: number) => jstIso(ms).slice(0, 10);

export const rateKey = (row: Pick<JpyRow, 'closedAt' | 'currency'>) =>
  `${row.currency}:${jstDate(row.closedAt)}`;

/** Oldest first. A row the ledger gave no close time cannot be dated or priced, so it is left out. */
export const jpyRows = (flows: ReadonlyArray<Flow>, rlusd: ReadonlyArray<RlusdFlow>) =>
  [
    ...flows.map((flow) => ({
      amount: formatXrp(flow.drops),
      currency: 'XRP' as const,
      flow,
      units: Number(flow.drops) / 1e6,
    })),
    ...rlusd.map((flow) => ({
      amount: formatMicro(flow.micro),
      currency: 'RLUSD' as const,
      flow,
      units: Number(flow.micro) / 1e6,
    })),
  ]
    .flatMap((row): Array<JpyRow> =>
      row.flow.closedAt === null ? [] : [{ ...row, closedAt: row.flow.closedAt }],
    )
    .sort((a, b) => a.closedAt - b.closedAt);

const bitbankCandles = v.object({
  data: v.object({
    candlestick: v.array(
      v.object({
        ohlcv: v.array(
          v.tuple([v.string(), v.string(), v.string(), v.string(), v.string(), v.number()]),
        ),
      }),
    ),
  }),
});

/**
 * NTA 暗号資産 FAQ 1-4: a donation's value is the market price when the wallet received it, or, when the price did not
 * swing much, the previous day's last trade price published by a 価格等公表者. bitbank (a registered exchange) publishes
 * hourly candles by UTC day; the 14:00Z candle closes at 00:00 JST, so its close is the previous JST day's last price.
 */
export const bitbankPreviousClose = (date: string) => {
  const previous = new Date(Date.parse(`${date}T00:00:00Z`) - DAY_MS).toISOString().slice(0, 10);

  return {
    candleStart: Date.parse(`${previous}T14:00:00Z`),
    previous,
    url: `https://public.bitbank.cc/xrp_jpy/candlestick/1hour/${previous.replaceAll('-', '')}`,
  };
};

export const closeOf = (body: unknown, candleStart: number) => {
  const parsed = v.safeParse(bitbankCandles, body);
  const candle = parsed.success
    ? parsed.output.data.candlestick[0]?.ohlcv.find((ohlcv) => ohlcv[5] === candleStart)
    : undefined;
  const close = candle ? Number(candle[3]) : Number.NaN;

  return Number.isFinite(close) && close > 0 ? close : null;
};

const xrpRate = async (date: string): Promise<JpyRate | null> => {
  const { candleStart, previous, url } = bitbankPreviousClose(date);

  try {
    const response = await fetch(url, { signal: AbortSignal.timeout(8000) });
    const rate = response.ok ? closeOf(await response.json(), candleStart) : null;

    return rate === null ? null : { basis: previous, rate, source: 'bitbank XRP/JPY 前日終値' };
  } catch {
    return null;
  }
};

// RLUSD has no yen market on a Japanese exchange: it is valued as US dollars at the day's ECB USD/JPY reference rate.
const rlusdRate = (date: string): Promise<JpyRate | null> =>
  fetchRoute('/api/fx', { query: { date }, retry: 0 })
    .then(({ date: day, rateJpy, source }) =>
      source === 'ecb-frankfurter'
        ? { basis: day, rate: rateJpy, source: 'ECB USD/JPY 参考レート' }
        : null,
    )
    .catch(() => null);

/** One request per currency and JST day, four at a time. A rate that could not be read is null. */
export const fetchJpyRates = async (rows: ReadonlyArray<JpyRow>) => {
  const keys = [...new Set(rows.map(rateKey))];
  const rates = new Map<string, JpyRate | null>();

  for (let start = 0; start < keys.length; start += 4) {
    const batch = keys.slice(start, start + 4);
    const quotes = await Promise.all(
      batch.map((key) => {
        const [currency, date = ''] = key.split(':');

        return currency === 'XRP' ? xrpRate(date) : rlusdRate(date);
      }),
    );

    for (const [index, key] of batch.entries()) {
      rates.set(key, quotes[index] ?? null);
    }
  }

  return rates;
};

const yen = (row: JpyRow, rate: JpyRate | null | undefined) =>
  rate ? Math.round(row.units * rate.rate) : null;

const toCsv = (rows: ReadonlyArray<ReadonlyArray<string>>) =>
  `\uFEFF${rows.map((row) => row.map(cell).join(',')).join('\r\n')}\r\n`;

const party = (row: JpyRow, labels: ReadonlyMap<string, string>) =>
  escapeCsvFormula(labels.get(row.flow.counterparty) ?? row.flow.counterparty);

// Testnet XRP and RLUSD have no value, yet the yen uses mainnet rates: 取引内容 is the one column every importer keeps.
const TESTNET_NOTE = '[テストネット参考値] ';

/**
 * freee会計「明細アップロード」の銀行口座形式: 取引日, 出金額 and 入金額 in whole yen, 取引内容. freee asks which
 * column is which on upload, so the extra columns to the right are kept for the audit trail. freee asks for 0-yen rows
 * to be deleted before upload, so a row worth under 1 yen is left out.
 */
export const freeeCsv = (
  rows: ReadonlyArray<JpyRow>,
  rates: ReadonlyMap<string, JpyRate | null>,
  labels: ReadonlyMap<string, string>,
  testnet: boolean,
) =>
  toCsv([
    [
      '取引日',
      '出金額',
      '入金額',
      '取引内容',
      '通貨',
      '数量',
      '円換算レート',
      'レート基準日',
      'レート出典',
      '取引ハッシュ',
    ],
    ...rows.flatMap((row) => {
      const rate = rates.get(rateKey(row));
      const value = yen(row, rate);
      const out = row.flow.direction === 'out';

      if (value === 0) {
        return [];
      }

      return [
        [
          jstDate(row.closedAt).replaceAll('-', '/'),
          out ? String(value ?? '') : '',
          out ? '' : String(value ?? ''),
          `${testnet ? TESTNET_NOTE : ''}${out ? '送金' : '受取'} ${row.amount} ${row.currency} ${party(row, labels)}`,
          row.currency,
          row.amount,
          rate ? String(rate.rate) : '',
          rate?.basis ?? '',
          rate?.source ?? '',
          row.flow.hash,
        ],
      ];
    }),
  ]);
