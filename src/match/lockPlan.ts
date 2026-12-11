export const DAY_MS = 86_400_000;
export const MAX_UNITS = 40;

// A box deadline wins only when it is more than a day away; otherwise the sponsor's day count runs from now.
export const cancelAfterMs = (deadlineMs: number | null, days: number, nowMs: number) => {
  const soonest = nowMs + DAY_MS;

  return deadlineMs !== null && deadlineMs > soonest ? deadlineMs : nowMs + days * DAY_MS;
};

// Each entry is how many units one passkey confirmation covers; the last batch is the remainder.
export const batchSizes = (total: number, max: number) => {
  const sizes: Array<number> = [];

  for (let start = 0; start < total; start += max) {
    sizes.push(Math.min(max, total - start));
  }

  return sizes;
};
