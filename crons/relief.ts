import * as v from 'valibot';
import { defineScheduled } from 'void';
import { cancelExpiredGrants, hasDueEscrow } from '../src/relief/ledger.ts';
import { type OracleAi, pinAttestation, recordAttestationOnce } from '../src/relief/oracleRun.ts';
import { syncReceipts } from '../src/relief/receipts.ts';
import { CANCEL_SLOT, reserveResident } from '../src/relief/reservation.ts';
import { historyClient } from '../src/xrpl/serverClient.ts';

// The keeper returns an expired relief escrow only after this many seconds past its CancelAfter: a visitor can return
// it from their own wallet first (src/relief/ui). The ledger still refuses EscrowFinish from CancelAfter on, so the
// wait costs the donor nothing but time. Cloudflare's shortest cron interval is a minute; each run asks the ledger for
// the donors' open escrows, which carry their own CancelAfter, and reads the history only when one is due.
const KEEPER_GRACE_SECONDS = 60;

export const cron = '* * * * *';
// The scheduled event's own bindings, not `void/env`: on Cloudflare that import read the seed as unset inside a cron
// (every run ended "ok" without sending), while the same secret was set for requests.
const bindings = v.object({
  // Workers AI, reached through the same AI Gateway as /agent (env.ts AI_GATEWAY_ID). Unset in local dev and tests.
  AI: v.optional(
    v.custom<OracleAi>((value) => typeof value === 'object' && value !== null && 'run' in value),
  ),
  AI_GATEWAY_ID: v.optional(v.string(), 'ai'),
  // The attestation's IPFS copy (src/relief/oracleRun.ts pinAttestation); none without it.
  PINATA_JWT: v.optional(v.string()),
  RELIEF_DEMO_SEED: v.optional(v.string()),
  XRPL_NETWORK: v.optional(v.string(), 'xrpl:testnet'),
});

export default defineScheduled(async (controller, runtimeEnv) => {
  const { AI, AI_GATEWAY_ID, PINATA_JWT, RELIEF_DEMO_SEED, XRPL_NETWORK } = v.parse(
    bindings,
    runtimeEnv,
  );

  if (XRPL_NETWORK !== 'xrpl:testnet' || !RELIEF_DEMO_SEED) {
    // eslint-disable-next-line no-console -- the only trace in Workers Logs that the cron ran but could not sign
    console.warn('relief cron: skipped, not testnet or RELIEF_DEMO_SEED unset');

    return;
  }

  const client = historyClient('xrpl:testnet');

  // Returns come first, and a minute that returned one does nothing else: the damage oracle's model call has no bound of
  // ours, and it and the receipts each take much of the Worker's 50 subrequests. Read once a minute: each read costs
  // XRPL subrequests.
  if (await hasDueEscrow(client, Date.now() / 1000, KEEPER_GRACE_SECONDS)) {
    // A visitor's press on /relief may be returning the same escrows right now; the next minute tries again.
    const release = await reserveResident(CANCEL_SLOT);

    if (!release) {
      return;
    }

    let returned = false;

    try {
      const { hashes, results } = await cancelExpiredGrants(
        client,
        RELIEF_DEMO_SEED,
        KEEPER_GRACE_SECONDS,
      );

      returned = hashes.length > 0;

      if (results.length > 0) {
        // eslint-disable-next-line no-console -- each EscrowCancel hash and its result, for the dashboard's logs
        console.log('relief cron: returned expired escrows', results);
      }
    } catch (error) {
      // eslint-disable-next-line no-console -- why no escrow went back this minute
      console.error('relief cron: returns failed', error);
    } finally {
      await release();
    }

    // A minute whose returns all failed carries on: an escrow the keeper can never return (its donor deleted the RLUSD
    // trust line, tecNO_LINE) would otherwise keep the oracle and the receipts from ever running.
    if (returned) {
      return;
    }
  }

  // The damage oracle's attestation, once per event (src/relief/oracleRun.ts): one D1 read a minute once it exists. A
  // failure is logged.
  const oracle = await recordAttestationOnce({
    ai: AI,
    client,
    gatewayId: AI_GATEWAY_ID,
    master: RELIEF_DEMO_SEED,
  }).catch((error: unknown) => error);

  if (oracle === 'recorded' || oracle === 'failed' || oracle instanceof Error) {
    // eslint-disable-next-line no-console -- the run that asked the model, and how it ended
    console.log('relief cron: damage oracle', oracle);
  }

  // The IPFS copy is pinned here, never from the public GET: in the minute the attestation is recorded, and again once an
  // hour while it has none (a Pinata outage, or PINATA_JWT set later). Without the key this reads one D1 row and stops.
  if (
    oracle === 'recorded' ||
    (oracle === 'exists' && new Date(controller.scheduledTime).getUTCMinutes() === 30)
  ) {
    await pinAttestation(PINATA_JWT).catch((error: unknown) => {
      // eslint-disable-next-line no-console -- why the attestation has no IPFS copy
      console.error('relief oracle: not pinned to IPFS', error);
    });
  }

  // The grants' living receipts (src/relief/receipts.ts), only in a minute the oracle did not ask the model: both take
  // much of the Worker's 50 subrequests. A failure is logged.
  if (typeof oracle === 'string' && oracle !== 'recorded' && oracle !== 'failed') {
    const receipts = await syncReceipts(client, RELIEF_DEMO_SEED).catch((error: unknown) => error);

    if (!Array.isArray(receipts) || receipts.length > 0) {
      // eslint-disable-next-line no-console -- each receipt mint or rewrite with its hash or error, for the logs
      console.log('relief cron: receipts', receipts);
    }
  }
});
