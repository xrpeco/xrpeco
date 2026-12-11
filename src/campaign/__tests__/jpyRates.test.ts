import { afterEach, expect, test, vi } from 'vite-plus/test';
import { flow } from '../../test/fakes.ts';
import { fetchJpyRates, jpyRows } from '../jpyCsv.ts';

// 2026-12-08 in Japan; the bitbank candle that closes at 00:00 JST on that day starts 2026-12-07T14:00Z.
const DAY = Date.parse('2026-12-08T03:00:00Z');
const CANDLE_START = Date.parse('2026-12-07T14:00:00Z');

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' }, status });

const candleBody = {
  data: { candlestick: [{ ohlcv: [['100', '130', '90', '125.66', '1000', CANDLE_START]] }] },
};
const candle = json(candleBody);

const fx = (source: string) =>
  json({ date: '2026-12-08', pair: 'RLUSD/JPY', rateJpy: 155.4, source });

const rlusd = (micro: bigint, closedAt: number) => ({
  closedAt,
  counterparty: 'rDonor',
  direction: 'in' as const,
  hash: `R${micro}`,
  message: null,
  micro,
});

const rows = jpyRows(
  [
    flow('in', 'rDonor', 1_000_000n, { closedAt: DAY, hash: 'H1' }),
    flow('in', 'rDonor', 2_000_000n, { closedAt: DAY + 60_000, hash: 'H2' }),
  ],
  [rlusd(5_000_000n, DAY), rlusd(1_000_000n, DAY + 60_000)],
);

const answer = (rlusdReply: () => Response, xrpReply: () => Response = () => candle.clone()) => {
  const fetchMock = vi.fn(async (input: string | URL | Request) =>
    (typeof input === 'string' ? input : 'url' in input ? input.url : input.href).includes(
      'bitbank',
    )
      ? xrpReply()
      : rlusdReply(),
  );

  vi.stubGlobal('fetch', fetchMock);

  return fetchMock;
};

afterEach(() => {
  vi.unstubAllGlobals();
});

test('one request per currency and JST day, however many rows share it', async () => {
  const fetchMock = answer(() => fx('ecb-frankfurter'));

  const rates = await fetchJpyRates(rows);

  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(Object.fromEntries(rates)).toEqual({
    'RLUSD:2026-12-08': { basis: '2026-12-08', rate: 155.4, source: 'ECB USD/JPY 参考レート' },
    'XRP:2026-12-08': { basis: '2026-12-07', rate: 125.66, source: 'bitbank XRP/JPY 前日終値' },
  });
});

test('a rate answered with an error status reads as no rate', async () => {
  answer(
    () => fx('ecb-frankfurter'),
    () => json(candleBody, 503),
  );

  const rates = await fetchJpyRates(rows);

  expect(rates.get('XRP:2026-12-08')).toBeNull();
});

test('an RLUSD rate the server made up as a fallback reads as no rate', async () => {
  answer(() => fx('fallback-reference'));

  const rates = await fetchJpyRates(rows);

  expect(rates.get('RLUSD:2026-12-08')).toBeNull();
});
