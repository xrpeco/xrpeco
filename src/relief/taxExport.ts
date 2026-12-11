import type { LedgerGrant } from './engine.ts';

export type DailyFxQuote = {
  date: string;
  rateJpy: number;
  source: string;
};

const csvCell = (value: string | number) => {
  const text = String(value).replaceAll('"', '""');

  return /[",\n\r]/.test(text) ? `"${text}"` : text;
};

const statusJa: Record<LedgerGrant['status'], string> = {
  claimed: '受給確定 (EscrowFinish)',
  escrowed: '確保中 (EscrowCreate)',
  expired_ready: '期限切れ・返還待ち',
  reclaimed: '自動返還済 (EscrowCancel)',
};

export const toJstDate = (unixSeconds: number): string => {
  const jstMs = unixSeconds * 1000 + 9 * 60 * 60 * 1000;

  return new Date(jstMs).toISOString().slice(0, 10);
};

// The reference USD/JPY (RLUSD is pegged 1:1) that routes/api/fx.ts also answers with when it has no rate for a day.
// Not a market rate, so the CSV marks every row that uses it as 参考値(固定).
export const REFERENCE_RATE_JPY = 155.15;

/**
 * Japanese tax-record CSV (UTF-8 with BOM): one row per grant given, with the daily RLUSD/JPY reference rate and the
 * JPY equivalent. /relief runs on testnet only: its RLUSD has no value and its amounts are the rules' scaled down, so
 * every row is marked as a reference value.
 */
export const buildReliefTaxCsv = (
  grants: ReadonlyArray<LedgerGrant>,
  ratesByDate: ReadonlyMap<string, DailyFxQuote>,
): string => {
  const header = [
    '日付(JST)',
    '取引ステータス',
    '拠出元',
    '受給世帯',
    '対象ゾーン',
    'RLUSD数量',
    '日次レート(JPY/RLUSD)',
    '円換算額(JPY)',
    'レート出典',
    'エスクローSequence',
    '使途・備考',
    // Added after the original columns so an existing import mapping keeps working.
    'レート種別',
    'EscrowCreate取引ハッシュ',
    '決済取引ハッシュ(EscrowFinish/EscrowCancel)',
  ];

  const rows = grants.map((grant) => {
    const date = toJstDate(grant.createdAtUnix);
    const quote = ratesByDate.get(date);
    const rate = quote?.rateJpy ?? REFERENCE_RATE_JPY;
    const source = quote?.source ?? 'fallback-reference';
    const jpy = Math.round(grant.lockedRlusd * rate);

    return [
      date,
      statusJa[grant.status],
      grant.donorTitle,
      grant.householdName,
      grant.zoneName,
      grant.lockedRlusd,
      rate.toFixed(2),
      jpy,
      source,
      grant.sequence,
      grant.useRestriction,
      // The fixed fallback is not a market rate, and testnet RLUSD has no value at all: say both, so nobody files it.
      `${quote ? '日次レート' : '参考値(固定)'}・テストネット参考値`,
      grant.createHash,
      grant.settleHash ?? '',
    ];
  });

  return `\uFEFF${[header, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`;
};
