// D1 binds at most 100 parameters per statement, so long `IN (...)` lists and multi-row inserts are split.
export const D1_MAX_PARAMS = 100;

export const inChunks = <T>(items: ReadonlyArray<T>, size: number): Array<Array<T>> =>
  Array.from({ length: Math.ceil(items.length / size) }, (_, index) =>
    items.slice(index * size, (index + 1) * size),
  );

// Builds the non-empty tuple `db.batch()` requires, or null when there is nothing to run.
export const asBatch = <T>(items: ReadonlyArray<T>): [T, ...Array<T>] | null =>
  items.length > 0 ? [items[0], ...items.slice(1)] : null;
