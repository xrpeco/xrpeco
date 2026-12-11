import { db } from 'void/db';
import { STAFF_ACTIONS, staffAction } from '../../db/schema.ts';

/** Records who ran a staff action: after the ledger answered, except `code`, which is recorded before the claim code is handed out. */
export const recordStaffAction = async ({
  action,
  actorId,
  hashes,
  subject,
}: {
  action: (typeof STAFF_ACTIONS)[number];
  actorId: string;
  hashes: ReadonlyArray<string>;
  subject: string;
}) => {
  await db.insert(staffAction).values({
    action,
    actorId,
    at: new Date(),
    hashes: [...hashes],
    id: crypto.randomUUID(),
    subject,
  });
};
