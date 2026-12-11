import { db, eq, sql } from 'void/db';
import { env } from 'void/env';
import { deletion } from '../../db/schema.ts';
import { type DeletionKind, tombstoneKey } from './deletion.ts';

const keyOf = (kind: DeletionKind, owner: string, id: string) =>
  tombstoneKey(env.ECO_CHALLENGE_SECRET, kind, owner, id);

/** True when the owner deleted this item at or after `at`, so a copy signed back then must not be stored again. */
export const isDeleted = async ({
  at,
  id,
  kind,
  owner,
}: {
  at: number;
  id: string;
  kind: DeletionKind;
  owner: string;
}) => {
  const row = await db.query.deletion.findFirst({
    where: eq(deletion.key, keyOf(kind, owner, id)),
  });

  return row !== undefined && row.at >= at;
};

export const markDeleted = ({
  at,
  id,
  kind,
  owner,
}: {
  at: number;
  id: string;
  kind: DeletionKind;
  owner: string;
}) =>
  db
    .insert(deletion)
    .values({ at, key: keyOf(kind, owner, id) })
    .onConflictDoUpdate({
      set: { at: sql`max(${deletion.at}, excluded.at)` },
      target: deletion.key,
    });
