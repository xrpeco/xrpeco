import * as v from 'valibot';
import { defineHandler, defineMiddleware } from 'void';
import { readCappedJson } from '../../src/lib/readCapped.ts';
import { REFERENCE_RATE_JPY } from '../../src/relief/taxExport.ts';

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

// Fallback daily USD/JPY (RLUSD is 1:1 USD-pegged) rates when offline or for future scenario dates.
const FALLBACK_RATES = new Map<string, number>([
  ['2026-11-18', 154.62],
  ['2026-11-21', 154.88],
  ['2026-11-24', 155.15],
  ['2026-12-10', 155.4],
  ['2026-12-11', 155.25],
  ['2026-12-12', 155.3],
]);

const frankfurterResponse = v.object({
  date: v.string(),
  rates: v.object({
    JPY: v.number(),
  }),
});

const isoDay = v.pipe(
  v.string(),
  v.regex(DATE_PATTERN),
  // A well-formed but impossible day (`2026-02-31`) must not fall through to the fixed rates.
  v.check((raw) => {
    const day = new Date(`${raw}T00:00:00Z`);

    return !Number.isNaN(day.getTime()) && day.toISOString().slice(0, 10) === raw;
  }, 'Not a real date.'),
);

export const getQuery = v.object({
  date: v.optional(v.pipe(isoDay, v.description('YYYY-MM-DD'))),
});

const lookupRlusdJpyRate = async (
  date: string,
): Promise<{ date: string; rateJpy: number; source: 'ecb-frankfurter' | 'fallback-reference' }> => {
  const today = new Date().toISOString().slice(0, 10);
  const effectiveDate = date > today ? today : date;

  try {
    // One Frankfurter request per date a day: a past date's rate never changes, today's may lag until the edge expires it.
    const response = await fetch(`https://api.frankfurter.app/${effectiveDate}?from=USD&to=JPY`, {
      cf: { cacheEverything: true, cacheTtl: 86_400 },
      signal: AbortSignal.timeout(4000),
    });

    if (response.ok) {
      const parsed = v.safeParse(frankfurterResponse, await readCappedJson(response, 16 * 1024));

      if (parsed.success) {
        return {
          date: parsed.output.date,
          rateJpy: Number(parsed.output.rates.JPY.toFixed(2)),
          source: 'ecb-frankfurter',
        };
      }
    }
  } catch {
    // Network unavailable or timeout: fall through to deterministic reference rate.
  }

  return {
    date,
    rateJpy: FALLBACK_RATES.get(date) ?? REFERENCE_RATE_JPY,
    source: 'fallback-reference',
  };
};

// Void builds a new Response from a returned object, so a header set inside the handler is dropped. Set after it.
// Only a 200 is shared: a refused query must not be cached at the edge.
const cacheOneHour = defineMiddleware(async (c, next) => {
  await next();

  if (c.res.ok) {
    c.header('cache-control', 'public, max-age=3600');
  }
});

export const GET = defineHandler(
  cacheOneHour,
  defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
    const date = query.date ?? new Date().toISOString().slice(0, 10);
    const quote = await lookupRlusdJpyRate(date);

    return {
      ...quote,
      pair: 'RLUSD/JPY',
      pegNote:
        'RLUSD is pegged 1:1 to USD. `source` names where this USD/JPY rate came from; it is for reference in Japanese bookkeeping.',
    };
  }),
);
