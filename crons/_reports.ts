import { and, db, eq, isNotNull, isNull } from 'void/db';
import { campaignUpdate } from '../db/schema.ts';
import { signedReport } from '../src/campaign/proofName.ts';
import { pinJsonToIpfs } from '../src/lib/ipfs.ts';

// A few per run: pins share the deploy's daily Pinata allowance with new reports.
const REPINS_PER_RUN = 5;

/**
 * Pins the reports whose first pin failed (no key, quota spent, Pinata down), from the signature D1 kept. `jwt` comes
 * from the scheduled event's own bindings: `void/env` reads secrets as unset inside a cron, so every run pinned nothing.
 */
export const repinReports = async (jwt: string | undefined) => {
  if (!jwt) {
    return;
  }

  const rows = await db
    .select()
    .from(campaignUpdate)
    .where(and(isNull(campaignUpdate.cid), isNotNull(campaignUpdate.proof)))
    .orderBy(campaignUpdate.createdAt)
    .limit(REPINS_PER_RUN);

  for (const row of rows) {
    if (!row.proof) {
      continue;
    }

    const pinned = await pinJsonToIpfs({
      content: signedReport({
        body: row.body,
        campaignId: row.campaignId,
        photo: row.photo,
        proof: row.proof,
        txHashes: row.txHashes,
      }),
      jwt,
      name: `xrpeco report ${row.campaignId}`,
    });

    if (pinned) {
      await db.update(campaignUpdate).set({ cid: pinned.cid }).where(eq(campaignUpdate.id, row.id));
    }
  }
};
