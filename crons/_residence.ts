import * as v from 'valibot';
import { defineScheduled } from 'void';
import { db, inArray, isNotNull } from 'void/db';
import { registerBinding } from '../db/schema.ts';
import { certificateRevoked } from '../src/demo/authority.ts';
import { JUMIN_ROLE } from '../src/demo/keys.ts';
import { submitAs, withRole } from '../src/relief/ledger.ts';
import { CREDENTIALS, credentialDeleteTx, readCredential } from '../src/xrpl/credential.ts';
import { historyClient } from '../src/xrpl/serverClient.ts';

// The scheduled event's own bindings, not `void/env` (see crons/relief.ts).
const bindings = v.object({
  RELIEF_DEMO_SEED: v.optional(v.string()),
  XRPL_NETWORK: v.optional(v.string(), 'xrpl:testnet'),
});

// MAX_SIGNED_TOGETHER in src/xrpl/send.ts (not exported): one submitAs call sends at most this many.
const MAX_PER_RUN = 20;

/**
 * Daily (crons/periodic.ts): a My Number signing certificate is revoked when its holder moves, so a residence credential
 * it backed ends the same day instead of at its one-year expiry. Licence and counter credentials have no certificate
 * to check; they run to their expiry or until the holder verifies again.
 */
export const sweepRevokedResidence = defineScheduled(async (_controller, runtimeEnv) => {
  const { RELIEF_DEMO_SEED: master, XRPL_NETWORK } = v.parse(bindings, runtimeEnv);

  if (XRPL_NETWORK !== 'xrpl:testnet' || !master) {
    return;
  }

  const [rows, isRevoked] = await Promise.all([
    db
      .select({ address: registerBinding.address, evidence: registerBinding.evidence })
      .from(registerBinding)
      .where(isNotNull(registerBinding.evidence)),
    certificateRevoked(master),
  ]);

  // The rest stay in register_binding and go out on the next daily run.
  const revoked = rows
    .flatMap((row) => (row.evidence && isRevoked(row.evidence) ? [row.address] : []))
    .slice(0, MAX_PER_RUN);

  if (revoked.length === 0) {
    return;
  }

  const client = historyClient('xrpl:testnet');

  await withRole(master, JUMIN_ROLE, async (issuer) => {
    const held = await Promise.all(
      revoked.map((subject) =>
        readCredential(client, { issuer: issuer.address, kind: 'JUMIN', subject }),
      ),
    );

    // One transaction per wallet in one call, at most MAX_PER_RUN a day.
    const txs = revoked.flatMap((subject, index) =>
      held[index]
        ? [
            credentialDeleteTx({
              issuer: issuer.address,
              sender: issuer.address,
              subject,
              type: CREDENTIALS.JUMIN,
            }),
          ]
        : [],
    );

    if (txs.length > 0) {
      await submitAs(client, issuer, txs);
    }
  });

  await db.delete(registerBinding).where(inArray(registerBinding.address, revoked));
});
