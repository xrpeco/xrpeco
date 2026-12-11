import * as v from 'valibot';
import { defineHandler } from 'void';
import { env } from 'void/env';
import { ClientError, submitAndWait } from 'xrp-dev/client';
import { COSIGNERS } from '../../src/demo/keys.ts';
import { RELIEF_ISSUER } from '../../src/demo/scenario.ts';
import { requireStaff } from '../../src/lib/staff.ts';
import {
  addCosignature,
  continueAfterCosign,
  cosignAs,
  cosignRefusal,
  cosignSigners,
  cosignTx,
  expireCosign,
  markCosignSubmitted,
  openCosigns,
  readCosign,
} from '../../src/relief/cosign.ts';
import { awaitLedger } from '../../src/xrpl/failover.ts';
import { siteOrigin } from '../../src/xrpl/issuerDid.ts';
import { readSignerList } from '../../src/xrpl/multisig.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';

// The second signature on the issuer's transactions (src/relief/cosign.ts). Staff only, both ways: the list
// names households, and approving signs with a relief key.

const TESTNET = 'xrpl:testnet';

const hex = v.pipe(v.string(), v.regex(/^[0-9A-F]+$/i), v.maxLength(200));

export const postBody = v.object({
  id: v.pipe(v.string(), v.uuid()),
  // A signature made elsewhere (the reviewer's or another signer's own device) over the request's tx. Without
  // one, the server signs with the reviewer's server-held key: on testnet the seed derives all three.
  signer: v.optional(v.object({ Account: classicAddress, SigningPubKey: hex, TxnSignature: hex })),
});

export const GET = defineHandler(async (c) => {
  requireStaff(c);

  const rows = await openCosigns();

  return {
    requests: rows.map((row) => ({
      createdBy: row.createdBy,
      expiresAt: row.expiresAt.getTime(),
      householdId: row.householdId,
      id: row.id,
      signers: cosignSigners(row).map((signer) => signer.Account),
      tx: cosignTx(row),
      txHash: row.txHash,
    })),
  };
});

export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const staff = requireStaff(c);
  const master = env.RELIEF_DEMO_SEED;

  if (env.XRPL_NETWORK !== TESTNET || !master) {
    return c.json({ error: 'not_configured' }, 503);
  }

  const row = await readCosign(body.id);

  if (!row) {
    return c.json({ error: 'cosign_not_found' }, 404);
  }

  const refused = cosignRefusal(row, staff.id);

  if (refused) {
    return c.json({ error: refused }, 409);
  }

  const client = historyClient(TESTNET);
  const list = await readSignerList(client, RELIEF_ISSUER);

  if (!list) {
    return c.json({ error: 'no_signer_list' }, 409);
  }

  const signer = body.signer ?? cosignAs(master, COSIGNERS.reviewer, cosignTx(row));
  const added = await addCosignature(row, signer, list, staff.id);

  if ('refused' in added) {
    return c.json({ error: added.refused }, 409);
  }

  if (!added.blob) {
    return { hashes: [], submitted: false };
  }

  let sent: Awaited<ReturnType<typeof submitAndWait>>;

  try {
    sent = await submitAndWait(client, added.blob);
  } catch (error) {
    // tef/tel: the ledger will never take this blob as signed. Its Sequence was used by another issuer transaction,
    // its LastLedgerSequence passed, or the fee fixed at request time is now too low. Free the issuer for a new one.
    const result =
      error instanceof ClientError && error.reason === 'rejected'
        ? /^te[fl][A-Z_]+/.exec(error.message)?.[0]
        : undefined;

    if (!result) {
      throw error;
    }

    await expireCosign(row.id);

    return c.json({ error: 'cosign_stale', result }, 409);
  }

  // A tec result used the request's Sequence too, so the same blob can never land again: the request is closed either
  // way, as submitted only when the transaction did what it asked, otherwise as failed.
  if (sent.transaction_result !== 'tesSUCCESS') {
    await expireCosign(row.id);

    return c.json({ error: sent.transaction_result, hash: sent.hash }, 409);
  }

  await markCosignSubmitted(row.id, sent.hash);
  // The household's step reads the ledger at once. A node still writing the credential's ledger answers from the one
  // before it, and the step would then ask for the same credential again instead of accepting it.
  await awaitLedger(client, sent.tx.ledger_index);

  // The credential is on the ledger; the household accepts it, and an older household's proxy steps follow.
  const next = await continueAfterCosign(
    client,
    master,
    row,
    siteOrigin(env.AUTH_ORIGINS, c.req.url),
  );

  if (next && 'refused' in next) {
    return c.json({ error: next.refused }, 409);
  }

  return {
    hashes: [sent.hash, ...(next?.hashes ?? [])],
    pending: next?.pending,
    submitted: true,
  };
});
