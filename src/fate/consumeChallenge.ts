import { db, lt } from 'void/db';
import { usedChallenge } from '../../db/schema.ts';

// Inserting the nonce is the check: a second insert of the same nonce conflicts and returns no row.
export const consumeChallenge = async (nonce: string, expiresAtMs: number) => {
  const [, inserted] = await db.batch([
    db.delete(usedChallenge).where(lt(usedChallenge.expiresAt, new Date())),
    db
      .insert(usedChallenge)
      .values({ expiresAt: new Date(expiresAtMs), nonce })
      .onConflictDoNothing()
      .returning({ nonce: usedChallenge.nonce }),
  ]);

  return inserted.length === 1;
};
