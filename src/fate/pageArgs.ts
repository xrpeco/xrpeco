import type { JsonValue } from 'xrp-dev/x402';

// fate's Drizzle adapter takes a nested list's `first`/`last` from the client as is, and `list()` has no
// server-side cap, so `flows(first: 1e6)` would read every row, and a negative size runs with no LIMIT at all.
// Clamped to 1..PAGE_MAX before fate sees the request.
const PAGE_MAX = 200;

// fate runs every operation of a request at once (Promise.all) and parses no count limit, while the limiter charges
// one token per request: 4,700 operations fit the 256 KiB body. The client batches only what one screen asks for.
export const OPERATIONS_MAX = 100;

/**
 * The fate request body with every numeric `first`/`last` held between 1 and PAGE_MAX, or null when it carries more
 * than OPERATIONS_MAX operations. No mutation input uses those names, so only page sizes are touched. Throws on
 * invalid JSON.
 */
export const clampPageSizes = (body: string): string | null => {
  const parsed: unknown = JSON.parse(body, (key, value: JsonValue) =>
    (key === 'first' || key === 'last') && Number.isFinite(value)
      ? Math.max(1, Math.min(Math.trunc(Number(value)), PAGE_MAX))
      : value,
  );
  const operations =
    typeof parsed === 'object' && parsed !== null && 'operations' in parsed
      ? parsed.operations
      : null;

  return Array.isArray(operations) && operations.length > OPERATIONS_MAX
    ? null
    : JSON.stringify(parsed);
};
