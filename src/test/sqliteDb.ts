import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { drizzle } from 'drizzle-orm/sqlite-proxy';
import { adapterSchema } from '../../.void/better-auth-schema.ts';
import schema from '../../db/schema.ts';
import { D1_MAX_PARAMS } from '../lib/d1.ts';

// A real SQLite with the project's own migrations applied, behind the same drizzle query builder the routes use, for
// tests that must see what a route really writes (unique keys, all-or-nothing batches). D1 is SQLite, so the SQL runs
// as it does in production.
const raw = new DatabaseSync(':memory:', { enableForeignKeyConstraints: true });

const migrations = join(process.cwd(), 'db', 'migrations');

for (const file of readdirSync(migrations)
  .filter((name) => name.endsWith('.sql'))
  .toSorted()) {
  for (const statement of readFileSync(join(migrations, file), 'utf8').split(
    '--> statement-breakpoint',
  )) {
    if (statement.trim()) {
      raw.exec(statement);
    }
  }
}

const run = (sql: string, params: Array<unknown>, method: string) => {
  // D1 refuses more than 100 parameters in one statement; node:sqlite would accept thousands, so a query that lost
  // its `inChunks` split must fail here as it would in production.
  if (params.length > D1_MAX_PARAMS) {
    throw new Error(
      `D1 binds at most ${D1_MAX_PARAMS} parameters per statement, got ${params.length}`,
    );
  }

  const statement = raw.prepare(sql);
  // SAFETY: drizzle binds only strings, numbers and null for these tables.
  const bound = params as Array<SQLInputValue>;

  if (method === 'run') {
    statement.run(...bound);

    return { rows: [] };
  }

  statement.setReturnArrays(true);
  // Rows come back as arrays (column order), which is what the proxy driver expects.
  const rows = statement.all(...bound).map((row) => Object.values(row));

  // `get` with no row must answer no row: drizzle's proxy turns an empty array into a record of undefined columns.
  return { rows: method === 'get' ? rows[0] : rows };
};

export const db = drizzle(
  async (sql, params, method) => run(sql, params, method),
  // D1's batch is atomic: either every statement lands or none does.
  async (queries) => {
    raw.exec('BEGIN');

    try {
      const answers = queries.map((query) => run(query.sql, query.params, query.method));

      raw.exec('COMMIT');

      return answers;
    } catch (error) {
      raw.exec('ROLLBACK');

      throw error;
    }
  },
  { schema },
);

/**
 * The schema production hands Better Auth's drizzle adapter (`.void/better-auth-db.ts`, written by `void prepare`), so
 * the auth tests read the same tables and indexes, passkey included, under the same model names.
 */
export const authSchema = adapterSchema;

/** Empties the tables a test may have written. */
export const clearTables = (...tables: Array<string>) => {
  for (const table of tables) {
    raw.exec(`DELETE FROM ${table}`);
  }
};

/** The account a test's campaign or ledger row points at; D1 enforces the key, so the parent must exist here too. */
export const seedUser = (id: string) =>
  db
    .insert(schema.user)
    .values({
      createdAt: new Date(),
      email: `${id}@example.test`,
      emailVerified: true,
      id,
      name: id,
      updatedAt: new Date(),
    })
    .onConflictDoNothing();
