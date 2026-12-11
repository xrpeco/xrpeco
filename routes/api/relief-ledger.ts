import * as v from 'valibot';
import { defineHandler } from 'void';
import { env } from 'void/env';
import type { RpcClient } from 'xrp-dev/client';
import { registerAddress } from '../../src/demo/keys.ts';
import {
  AFTERSHOCK_SCENARIO,
  DISASTER_ZONES,
  DONOR_LAYERS,
  RELIEF_PROXY,
  RELIEF_SCENARIO,
} from '../../src/demo/scenario.ts';
import { requireStaff } from '../../src/lib/staff.ts';
import { sendPushes, vapidKeys } from '../../src/news/push.ts';
import { issueOrRequestCosign, revokeOrRequestCosign } from '../../src/relief/cosign.ts';
import {
  evaluateEligibility,
  findHousehold,
  findZone,
  type LedgerGrant,
} from '../../src/relief/engine.ts';
import {
  cancelExpiredGrants,
  hasDueEscrow,
  claimCodeFor,
  claimGrant,
  createGrantEscrows,
  createTopUpEscrow,
  NoTrustLineError,
  proxyRefusal,
  readReliefGrants,
} from '../../src/relief/ledger.ts';
import { claimNotice } from '../../src/relief/notify.ts';
import { attestedTier, sha256Hex } from '../../src/relief/oracle.ts';
import { readStoredAttestation, recordAnchor } from '../../src/relief/oracleRun.ts';
import { postBody } from '../../src/relief/requests.ts';
import {
  CANCEL_SLOT,
  ESCROW_SLOT,
  PROXY_SLOT,
  reserveResident,
} from '../../src/relief/reservation.ts';
import { recordStaffAction } from '../../src/relief/staffLog.ts';
import { wardReports } from '../../src/relief/wardReports.ts';
import { CANCEL_MARGIN_SECONDS } from '../../src/xrpl/escrow.ts';
import { siteOrigin } from '../../src/xrpl/issuerDid.ts';
import { RIPPLE_EPOCH } from '../../src/xrpl/rippleTime.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';

// A push that fails must never hide a claim the ledger already settled.
const notifyClaim = async (grant: LedgerGrant) => {
  const vapid = vapidKeys();

  if (vapid) {
    await sendPushes([claimNotice(grant)], vapid).catch(() => null);
  }
};

const logNotRecorded = (error: unknown) => {
  // eslint-disable-next-line no-console
  console.error('staff_action not recorded', error);
};

const TESTNET = 'xrpl:testnet';
const validatedLedger = v.object({ ledger: v.object({ close_time: v.number() }) });

export const GET = defineHandler(async () => {
  const client = historyClient(TESTNET);
  const master = env.RELIEF_DEMO_SEED;

  const [{ complete, grants }, reports, ledgerCloseUnix] = await Promise.all([
    readReliefGrants(client),
    // A report count is a record: one that cannot be read must not hide the escrows. The register is the mock one.
    master
      ? wardReports({
          client,
          register: registerAddress(master),
          zones: DISASTER_ZONES,
        }).catch(() => null)
      : null,
    // The ledger refuses EscrowCancel until its own close time passes CancelAfter, so the page counts expired escrows by
    // this clock, not the browser's or ours.
    client
      .request('ledger', { ledger_index: 'validated' })
      .then((result) => v.parse(validatedLedger, result).ledger.close_time + RIPPLE_EPOCH)
      .catch(() => null),
  ]);

  return { complete, configured: Boolean(master), grants, ledgerCloseUnix, reports };
});

// One shape for every action, so the page reads what it needs without branching on which one it sent. Refusals stay
// `c.json(..., status)`: Void leaves Response out of the typed output, and the client gets them as a FetchError.
type ActionResult = {
  /** The household already holds this disaster's eligibility credential: the ledger allows one per event. */
  alreadyIssued?: boolean;
  /** The issuer has a SignerList: the credential waits for a second staff member's signature (/api/relief-cosign). */
  pending?: { expiresAt: number; id: string; txHash: string };
  escrows?: Array<{ createHash: string; donorId: string; fulfillment: string }>;
  /** `code`: the claim code of the grant asked for. */
  fulfillment?: string;
  failed?: Array<{ donorId: string; error: string }>;
  hashes?: Array<string>;
};
const OPEN_ACTIONS: ReadonlySet<string> = new Set(['claim', 'cancel']);

const findEscrowedGrant = async (client: RpcClient, createHash: string) => {
  const grant = (await readReliefGrants(client)).grants.find(
    (item) => item.createHash.toUpperCase() === createHash,
  );

  return grant?.status === 'escrowed' ? grant : null;
};

export const POST = defineHandler.withValidator({ body: postBody })(async (
  c,
  { body },
): Promise<ActionResult | Response> => {
  // Signing with the server-held keys for donor money or a credential is staff work. Claiming stays open so a household
  // or its proxy needs no account, and so does returning expired escrows: the ledger accepts EscrowCancel from anyone
  // once CancelAfter has passed, the money can only go back to its donor, and the keeper key just pays the fee.
  if (!OPEN_ACTIONS.has(body.action)) {
    requireStaff(c);
  }

  const master = env.RELIEF_DEMO_SEED;

  if (env.XRPL_NETWORK !== TESTNET || !master) {
    return c.json({ error: 'not_configured' }, 503);
  }

  const client = historyClient(TESTNET);

  if (body.action === 'cancel') {
    // The same cheap check as the cron: the ledger's open escrows carry their CancelAfter, so the donors' history
    // (up to five pages each) is read only when something is due. Anyone can press this.
    if (!(await hasDueEscrow(client))) {
      return c.json({ error: 'not_expired' }, 409);
    }

    // Re-read from the ledger, never the page's clock; one at a time so two presses (or a press and the cron) send once.
    const release = await reserveResident(CANCEL_SLOT);

    if (!release) {
      return c.json({ error: 'cancel_busy' }, 409);
    }

    try {
      const { failed, hashes } = await cancelExpiredGrants(client, master);

      if (hashes.length === 0 && failed.length === 0) {
        return c.json({ error: 'not_expired' }, 409);
      }

      return { failed, hashes };
    } finally {
      await release();
    }
  }

  if (body.action === 'code') {
    const staff = requireStaff(c);
    const grant = await findEscrowedGrant(client, body.createHash);

    if (!grant) {
      return c.json({ error: 'not_claimable' }, 409);
    }

    const fulfillment = claimCodeFor(master, grant);

    if (!fulfillment) {
      return c.json({ error: 'no_code' }, 404);
    }

    // The code finishes the escrow, so who was handed it is kept.
    await recordStaffAction({
      action: 'code',
      actorId: staff.id,
      hashes: [],
      subject: grant.createHash,
    });

    return { fulfillment };
  }

  if (body.action === 'claim') {
    const grant = await findEscrowedGrant(client, body.createHash);

    // The ledger checks CancelAfter against its last closed ledger, which trails this clock: a finish sent in the
    // last seconds would pay its fee and fail.
    if (!grant || grant.cancelAfterUnix - Date.now() / 1000 <= CANCEL_MARGIN_SECONDS) {
      return c.json({ error: 'not_claimable' }, 409);
    }

    const hashes = await claimGrant(client, master, grant, body.fulfillment);

    c.executionCtx.waitUntil(notifyClaim(grant));

    return { hashes };
  }

  if (body.action === 'revokeProxy') {
    const staff = requireStaff(c);
    const revoked = await revokeOrRequestCosign(client, master, body.proxy, staff.id);

    if (!revoked) {
      return c.json({ error: 'not_a_proxy' }, 404);
    }

    if ('refused' in revoked) {
      return c.json({ error: revoked.refused }, 409);
    }

    // A co-signed revocation is recorded on its request (relief_cosign) instead. The ledger already took it, so a
    // failed log must not answer 500.
    if (!revoked.pending) {
      await recordStaffAction({
        action: 'revoke_proxy',
        actorId: staff.id,
        hashes: revoked.hashes,
        subject: body.proxy,
      }).catch(logNotRecorded);
    }

    return revoked;
  }

  const household = findHousehold(body.householdId);
  const zone = household ? findZone(household.zoneId) : undefined;

  if (!household || !zone) {
    return c.json({ error: 'unknown_household' }, 404);
  }

  // Re-evaluated here: the browser never chooses who is eligible or how much.
  const result = evaluateEligibility(
    household,
    zone,
    DONOR_LAYERS,
    body.action === 'escrow' && body.fullTerm,
  );

  if (!result.eligible) {
    return c.json({ error: 'not_eligible' }, 422);
  }

  if (body.action === 'aftershock') {
    const staff = requireStaff(c);

    // Issued as the first credential is, but with no proxy steps: those were set up with it (issueEligibility).
    const outcome = await issueOrRequestCosign(client, master, result, {
      createdBy: staff.id,
      eventCode: AFTERSHOCK_SCENARIO.eventCode,
      origin: siteOrigin(env.AUTH_ORIGINS, c.req.url),
      proxy: undefined,
    });

    return 'refused' in outcome ? c.json({ error: outcome.refused }, 409) : outcome;
  }

  if (body.action === 'credential') {
    // A proxy only matters to a household that lets one claim for it.
    if (body.proxy !== undefined && !household.elderlyOrLowSignal) {
      return c.json({ error: 'no_proxy_needed' }, 422);
    }

    const staff = requireStaff(c);
    const origin = siteOrigin(env.AUTH_ORIGINS, c.req.url);

    const issue = async () => {
      try {
        const outcome = await issueOrRequestCosign(client, master, result, {
          createdBy: staff.id,
          eventCode: RELIEF_SCENARIO.eventCode,
          origin,
          proxy: body.proxy,
        });

        return 'refused' in outcome ? c.json({ error: outcome.refused }, 409) : outcome;
      } catch (error) {
        if (error instanceof NoTrustLineError) {
          return c.json({ error: 'no_trust_line' }, 409);
        }

        throw error;
      }
    };

    if (body.proxy === undefined || body.proxy === RELIEF_PROXY) {
      return issue();
    }

    // The places among MAX_PROXIES are counted from the ledger and filled by a transaction, so one request at a time
    // holds the slot from the count to the issue (the credential is validated when issueEligibility returns).
    const release = await reserveResident(PROXY_SLOT);

    if (!release) {
      return c.json({ error: 'proxy_busy' }, 409);
    }

    try {
      const refusal = await proxyRefusal(client, body.proxy);

      if (refusal) {
        return c.json({ error: refusal }, refusal === 'proxy_limit' ? 409 : 422);
      }

      return await issue();
    } finally {
      await release();
    }
  }

  if (body.action === 'escrow' || body.action === 'topup') {
    const staff = requireStaff(c);
    // The damage oracle's attestation, read for a grant only: each new grant's memo names it (`orc`), and the ward's
    // severity tier in it sizes the international pool's grant (src/relief/engine.ts TIERED_RULE). Top-ups pay for the
    // aftershock, which the oracle did not assess. A failed read never blocks aid: the grant goes out without `orc` at
    // tier 0, the flat amount, and Verify recomputes it so.
    const attestation =
      body.action === 'escrow'
        ? await readStoredAttestation().catch((error: unknown) => {
            // eslint-disable-next-line no-console
            console.error('relief oracle: attestation not read; grant made without orc', error);

            return null;
          })
        : null;
    const oracle = attestation === null ? null : sha256Hex(attestation);

    // The ledger shows an escrow in account_tx only once it is validated, so the resident is reserved first: two
    // requests at once would otherwise both pass the one-open-grant check. A reservation that locked nothing is dropped.
    const releaseResident = await reserveResident(result.govIdHash);

    if (!releaseResident) {
      return c.json({ error: 'already_open' }, 409);
    }

    // Each donor key signs for one request at a time: two households at once would fill the same Sequence, and both
    // would pass the donor's budget read before either escrow is validated.
    let releaseSlot: Awaited<ReturnType<typeof reserveResident>>;

    try {
      releaseSlot = await reserveResident(ESCROW_SLOT);
    } catch (error) {
      await releaseResident();

      throw error;
    }

    if (!releaseSlot) {
      await releaseResident();

      return c.json({ error: 'escrow_busy' }, 409);
    }

    let created: Awaited<ReturnType<typeof createGrantEscrows>>;

    try {
      created =
        body.action === 'topup'
          ? await createTopUpEscrow({
              client,
              eventCode: AFTERSHOCK_SCENARIO.eventCode,
              master,
              result,
            })
          : await createGrantEscrows({
              again: body.again,
              client,
              master,
              oracle: oracle ?? undefined,
              result: evaluateEligibility(
                household,
                zone,
                DONOR_LAYERS,
                body.fullTerm,
                attestedTier(attestation, zone.id),
              ),
            });
    } catch (error) {
      await releaseResident();

      throw error;
    } finally {
      // Escrows may already be on the ledger: a 500 would hide them. The row expires with the reservation window.
      await releaseSlot().catch((error: unknown) => {
        // eslint-disable-next-line no-console
        console.error('escrow slot not released', error);
      });
    }

    if (!created.ok || created.escrows.length === 0) {
      await releaseResident();
    }

    if (!created.ok) {
      return c.json({ error: created.reason }, 409);
    }

    if (created.escrows.length > 0) {
      // The escrows are on the ledger: a 500 here would hide them and leave the resident reserved.
      await recordStaffAction({
        action: body.action,
        actorId: staff.id,
        hashes: created.escrows.map((item) => item.createHash),
        subject: household.id,
      }).catch(logNotRecorded);

      // The first escrow recorded with the hash is the attestation's ledger anchor (src/relief/oracleRun.ts
      // recordAnchor); a D1 failure must not hide the escrows.
      if (oracle !== null) {
        await recordAnchor({ createHash: created.escrows[0]!.createHash, sha256: oracle }).catch(
          (error: unknown) => {
            // eslint-disable-next-line no-console
            console.error('relief oracle: anchor not recorded', error);
          },
        );
      }
    }

    return created;
  }

  return c.json({ error: 'bad_request' }, 400);
});
