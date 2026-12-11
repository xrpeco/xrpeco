import { expect, test } from 'vite-plus/test';
import { flow } from '../../test/fakes.ts';
import {
  bitbankPreviousClose,
  closeOf,
  freeeCsv,
  jpyRows,
  rateKey,
  type JpyRate,
} from '../jpyCsv.ts';

// 2026-12-07 15:30Z is 2026-12-08 00:30 in Japan: the JST day, not the UTC one, picks the rate.
const AFTER_JST_MIDNIGHT = Date.parse('2026-12-07T15:30:00Z');

const rows = jpyRows(
  [
    flow('in', 'rDonor', 12_500_000n, { closedAt: AFTER_JST_MIDNIGHT, hash: 'HIN' }),
    flow('out', 'rPayee', 1_000_000_000n, { closedAt: AFTER_JST_MIDNIGHT + 60_000, hash: 'HOUT' }),
    flow('in', 'rUndated', 1_000_000n, { closedAt: null, hash: 'HNULL' }),
  ],
  [],
);
const rates = new Map<string, JpyRate | null>([
  ['XRP:2026-12-08', { basis: '2026-12-07', rate: 125.66, source: 'bitbank XRP/JPY 前日終値' }],
]);
const labels = new Map([['rPayee', '=HYPERLINK("x")']]);
const lines = (csv: string) =>
  csv
    .replace(/^\uFEFF/, '')
    .trimEnd()
    .split('\r\n');

test('rows are dated in Japan time and an undated row is left out', () => {
  expect(rows.map((row) => row.flow.hash)).toEqual(['HIN', 'HOUT']);
  expect(rateKey(rows[0]!)).toBe('XRP:2026-12-08');
});

test('the XRP rate is the close of the hourly candle that ends at midnight JST before the day', () => {
  const { candleStart, previous, url } = bitbankPreviousClose('2026-12-08');
  const body = {
    data: {
      candlestick: [
        {
          ohlcv: [
            ['1', '1', '1', '120.0', '1', candleStart - 3_600_000],
            ['1', '1', '1', '125.66', '1', candleStart],
          ],
        },
      ],
    },
  };

  expect(previous).toBe('2026-12-07');
  expect(url).toBe('https://public.bitbank.cc/xrp_jpy/candlestick/1hour/20261207');
  expect(candleStart).toBe(Date.parse('2026-12-07T14:00:00Z'));
  expect(closeOf(body, candleStart)).toBe(125.66);
  expect(closeOf({ data: { candlestick: [] } }, candleStart)).toBeNull();
});

test('freee rows put whole yen in 出金額 or 入金額 and keep the rate and hash', () => {
  const [header, gift, payout] = lines(freeeCsv(rows, rates, labels, false));

  expect(header).toBe(
    '取引日,出金額,入金額,取引内容,通貨,数量,円換算レート,レート基準日,レート出典,取引ハッシュ',
  );
  expect(gift).toBe(
    '2026/12/08,,1571,受取 12.5 XRP rDonor,XRP,12.5,125.66,2026-12-07,bitbank XRP/JPY 前日終値,HIN',
  );
  // 1000 XRP × 125.66; a stranger's label never starts a cell as a formula.
  expect(payout).toMatch(/^2026\/12\/08,125660,,"送金 1000 XRP '=HYPERLINK\(""x""\)",/);
});

test('freee gets no row worth under 1 yen, which its upload refuses', () => {
  const dust = jpyRows(
    [
      flow('in', 'rSpam', 1n, { closedAt: AFTER_JST_MIDNIGHT, hash: 'HDUST' }),
      flow('in', 'rDonor', 12_500_000n, { closedAt: AFTER_JST_MIDNIGHT, hash: 'HIN' }),
    ],
    [],
  );

  const csv = freeeCsv(dust, rates, labels, false);

  expect(lines(csv)).toHaveLength(2);
  expect(csv).not.toContain('HDUST');
});

test('a testnet freee file says in every 取引内容 that its yen is for reference only', () => {
  const [, ...body] = lines(freeeCsv(rows, rates, labels, true));

  expect(body).toHaveLength(2);
  for (const line of body) {
    expect(line).toContain('テストネット参考値');
  }
});
