// Factory for `vi.mock('void/db', () => import('./voidDb.ts'))`: routes the app's `void/db` to the SQLite test database.
export {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  isNull,
  like,
  lt,
  lte,
  ne,
  notInArray,
  or,
  sql,
} from 'drizzle-orm';
export type { SQL } from 'drizzle-orm';
export { db } from './sqliteDb.ts';
