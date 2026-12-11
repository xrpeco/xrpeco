import { expect, test } from 'vite-plus/test';
import { flow } from '../../test/fakes.ts';
import type { Flow } from '../../xrpl/ledger.ts';
import {
  cranesOf,
  daysLeft,
  flowsCsv,
  giftsSince,
  giftStats,
  goalPercent,
  hasEnded,
} from '../stats.ts';

const gift = (
  counterparty: string,
  xrp: number,
  closedAt: number | null,
  message: string | null = null,
) =>
  flow('in', counterparty, BigInt(xrp * 1_000_000), {
    closedAt,
    hash: `H${counterparty}${xrp}`,
    message,
  });

test('giftStats counts distinct donors, average, median and last gift', () => {
  const stats = giftStats([
    gift('rA', 1, 100),
    gift('rB', 3, 300),
    gift('rA', 10, null),
    gift('rC', 2, 200),
  ]);

  expect(stats.count).toBe(4);
  expect(stats.donors).toBe(3);
  expect(stats.total).toBe(16_000_000n);
  expect(stats.average).toBe(4_000_000n);
  expect(stats.median).toBe(2_500_000n);
  expect(stats.last).toBe(300);
  expect(giftStats([])).toMatchObject({ average: 0n, count: 0, last: null, median: 0n });
});

test('giftsSince counts only incoming flows closed at or after the box opened', () => {
  const payout: Flow = { ...gift('rP', 2, 500), direction: 'out' };

  const gifts = giftsSince(
    [gift('rFaucet', 100, 99), gift('rA', 1, 100), gift('rB', 3, 300), gift('rC', 5, null), payout],
    100,
  );

  expect(gifts.map((flow) => flow.counterparty)).toEqual(['rA', 'rB']);
  expect(giftStats(gifts).total).toBe(4_000_000n);
});

test('goalPercent caps at 100 and daysLeft rounds up to 0 once passed', () => {
  expect(goalPercent(250_000n, 1_000_000)).toBe(25);
  expect(goalPercent(5_000_000n, 1_000_000)).toBe(100);
  expect(daysLeft(86_400_000 * 2 + 1, 0)).toBe(3);
  expect(daysLeft(0, 1)).toBe(0);
});

test('a box has ended once its deadline is behind, and never when it has none', () => {
  expect(hasEnded(1000, 999)).toBe(false);
  expect(hasEnded(1000, 1000)).toBe(true);
  expect(hasEnded(1000, 5000)).toBe(true);
  expect(hasEnded(null, 5000)).toBe(false);
});

test('flowsCsv quotes cells with commas, quotes and newlines, and links each hash to the explorer', () => {
  const csv = flowsCsv(
    [gift('rA', 1.5, 0, 'がんばれ, "負けるな"')],
    new Map([['rA', 'Food bank']]),
    (hash) => `https://explorer.test/${hash}`,
  );

  expect(csv.split('\n')).toEqual([
    'date,direction,counterparty,label,amount,currency,message,hash,ledger,explorer,purpose,source_tag',
    '1970-01-01T00:00:00.000Z,in,rA,Food bank,1.5,XRP,"がんばれ, ""負けるな""",HrA1.5,,https://explorer.test/HrA1.5,general,',
  ]);
});

test('flowsCsv names a gift’s purpose from its DestinationTag and keeps the source tag', () => {
  const rows = flowsCsv(
    [
      { ...gift('rA', 1, 0), purpose: 2, sourceTag: 4_539_215 },
      { ...gift('rB', 1, 0), purpose: 99 },
      flow('out', 'rC', 1_000_000n, { closedAt: 0, hash: 'HOUT' }),
    ],
    new Map(),
  )
    .split('\n')
    .slice(1)
    .map((row) => row.split(',').slice(-2));

  expect(rows).toEqual([
    ['gienkin', '4539215'],
    ['99', ''],
    ['', ''],
  ]);
});

test('flowsCsv keeps a stranger’s memo from running as a spreadsheet formula', () => {
  const [, row] = flowsCsv(
    [gift('rA', 1, 0, '=HYPERLINK("http://evil.example")')],
    new Map([['rA', '+SUM(1)']]),
  ).split('\n');

  expect(row).toContain(`'+SUM(1)`);
  expect(row).toContain(`"'=HYPERLINK(""http://evil.example"")"`);
});

test('flowsCsv lists RLUSD gifts with their own currency and never converts them', () => {
  const rows = flowsCsv([gift('rA', 2, 0)], new Map(), undefined, [
    {
      closedAt: 0,
      counterparty: 'rB',
      direction: 'in',
      hash: 'HRLUSD',
      message: null,
      micro: 12_345_000n,
    },
  ])
    .split('\n')
    .slice(1)
    .map((row) => row.split(',').slice(4, 6));

  expect(rows).toEqual([
    ['2', 'XRP'],
    ['12.345', 'RLUSD'],
  ]);
});

// A thousand one-drop gifts would fold 満願 for a thousandth of an XRP; under one XRP a gift counts, but folds no crane.
test('a crane is a gift of one XRP or more', () => {
  expect(
    cranesOf([gift('rA', 1, 1), gift('rB', 0.999999, 2), gift('rC', 10, 3)]).map(
      (g) => g.counterparty,
    ),
  ).toEqual(['rA', 'rC']);
});
