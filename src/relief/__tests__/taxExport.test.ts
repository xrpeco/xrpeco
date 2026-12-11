import { expect, test } from 'vite-plus/test';
import { DONOR_LAYERS } from '../../demo/scenario.ts';
import type { LedgerGrant } from '../engine.ts';
import { buildReliefTaxCsv, type DailyFxQuote } from '../taxExport.ts';

// 15:30 UTC on 9 December is 00:30 JST on the 10th: the record's day is Japan's, not UTC's.
const grant: LedgerGrant = {
  lockedRlusd: 22.45,
  cancelAfterUnix: Date.parse('2026-12-09T15:33:00Z') / 1000,
  condition: null,
  createHash: 'A'.repeat(64),
  createdAtUnix: Date.parse('2026-12-09T15:30:00Z') / 1000,
  donorId: 'national',
  donorTitle: '日本国（支援法の国の負担）',
  householdId: 'hh-sato',
  householdName: '墨田区 世帯モデル A（78歳・単身）',
  id: 'B'.repeat(64),
  memo: null,
  owner: DONOR_LAYERS[0]!.wallet,
  sequence: 11,
  settleHash: null,
  status: 'escrowed',
  useRestriction: '生活再建基本資金',
  zoneName: '墨田区 京島',
};

const rowsOf = (csv: string) => csv.split('\r\n').slice(1, -1);

test('the tax CSV starts with a UTF-8 BOM and converts each grant at its JST day’s RLUSD/JPY rate', () => {
  const rates = new Map<string, DailyFxQuote>([
    ['2026-12-10', { date: '2026-12-10', rateJpy: 155.4, source: 'ecb-frankfurter' }],
  ]);

  const csv = buildReliefTaxCsv([grant], rates);

  expect(csv.startsWith('\uFEFF日付(JST),')).toBe(true);
  // 22.45 × 155.4 = 3488.73, rounded to the yen.
  expect(rowsOf(csv)).toEqual([
    `2026-12-10,確保中 (EscrowCreate),日本国（支援法の国の負担）,墨田区 世帯モデル A（78歳・単身）,墨田区 京島,22.45,155.40,3489,ecb-frankfurter,11,生活再建基本資金,日次レート・テストネット参考値,${'A'.repeat(64)},`,
  ]);
});

test('a day with no quote is marked as the fixed reference value, and every testnet row as a reference value', () => {
  const csv = buildReliefTaxCsv(
    [{ ...grant, settleHash: 'C'.repeat(64), status: 'reclaimed' }],
    new Map(),
  );

  // 22.45 × 155.15 = 3483.1175.
  expect(rowsOf(csv)).toEqual([
    `2026-12-10,自動返還済 (EscrowCancel),日本国（支援法の国の負担）,墨田区 世帯モデル A（78歳・単身）,墨田区 京島,22.45,155.15,3483,fallback-reference,11,生活再建基本資金,参考値(固定)・テストネット参考値,${'A'.repeat(64)},${'C'.repeat(64)}`,
  ]);
});
