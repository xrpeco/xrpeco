import type { SQL } from 'drizzle-orm';
import type { SQLiteColumn, SQLiteTable } from 'drizzle-orm/sqlite-core';
import { and, db, eq, lt } from 'void/db';

const DEFAULT_RESERVATION_MS = 2 * 60_000;

/**
 * Returns true only to the one caller whose insert won; an expired row for `key` (and `canExpire`, if given) is dropped first.
 */
export const claimReservation = async <T extends SQLiteTable>({
  canExpire,
  key,
  keyColumn,
  table,
  timestampColumn,
  ttlMs = DEFAULT_RESERVATION_MS,
  values,
}: {
  canExpire?: SQL;
  key: string;
  keyColumn: SQLiteColumn;
  table: T;
  timestampColumn: SQLiteColumn;
  ttlMs?: number;
  values: (now: Date) => T['$inferInsert'];
}): Promise<boolean> => {
  const now = Date.now();
  const expired = lt(timestampColumn, new Date(now - ttlMs));

  await db
    .delete(table)
    .where(
      canExpire ? and(eq(keyColumn, key), canExpire, expired) : and(eq(keyColumn, key), expired),
    );

  const inserted = await db
    .insert(table)
    .values(values(new Date(now)))
    .onConflictDoNothing()
    .returning({ key: keyColumn });

  return inserted.length > 0;
};
