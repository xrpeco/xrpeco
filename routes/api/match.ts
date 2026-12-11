import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, db, eq, gte, inArray, lt } from 'void/db';
import { env } from 'void/env';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { campaign, campaignPayee, matchEscrow, matchRelease } from '../../db/schema.ts';
import { CAMPAIGN_ID } from '../../src/campaign/id.ts';
import {
  CLAIM_STALE_MS,
  dateOfTx,
  tooLateToFinish,
  escrowKey,
  giftsRefusal,
  MATCH_GIFTS_MAX,
  matchCreateMemo,
  matchKeys,
  newSlot,
  readGift,
  txOf,
} from '../../src/match/match.ts';
import { isEntryMissing } from '../../src/xrpl/account.ts';
import { BATCH_MAX } from '../../src/xrpl/batch.ts';
import { isTxNotFound } from '../../src/xrpl/failover.ts';
import { readMemo } from '../../src/xrpl/meaning.ts';
import { classicAddress, txHash } from '../../src/xrpl/schemas.ts';
import { historyClient, serverClient } from '../../src/xrpl/serverClient.ts';

// `gifts`: of those hashes, which a release already used. The donor's own list, so a few dozen at most.
const giftList = v.pipe(
  v.string(),
  v.transform((text) => text.split(',').filter(Boolean)),
  v.array(txHash),
  v.maxLength(50),
);

export const getQuery = v.object({
  campaign: CAMPAIGN_ID,
  count: v.optional(v.pipe(v.string(), v.regex(/^[1-8]$/), v.toNumber(), v.maxValue(BATCH_MAX))),
  gifts: v.optional(giftList),
  sponsor: v.optional(classicAddress),
});

export const postBody = v.object({
  campaign: CAMPAIGN_ID,
  // One donor's gifts that together make one unit: a single gift, or up to MATCH_GIFTS_MAX small ones.
  gifts: v.pipe(
    v.array(txHash),
    v.minLength(1),
    v.maxLength(MATCH_GIFTS_MAX),
    v.check((hashes) => new Set(hashes).size === hashes.length, 'A gift can be cited once.'),
  ),
  owner: classicAddress,
  sequence: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(0xff_ff_ff_ff)),
});

const escrowEntry = v.object({
  CancelAfter: v.number(),
  Account: v.string(),
  Amount: v.pipe(v.string(), v.regex(/^\d+$/)),
  Condition: v.string(),
  Destination: v.string(),
  PreviousTxnID: v.string(),
});

const accountFlags = v.object({ account_flags: v.object({ depositAuth: v.boolean() }) });

const boxOf = async (id: string) =>
  (
    await db
      .select({ account: campaign.account })
      .from(campaign)
      .where(eq(campaign.id, id))
      .limit(1)
  )[0]?.account;

// Whoever the organizer is on the ledger: the box, the organizer's other boxes, and the addresses they named as payees.
const organizersOf = async ({ box, id }: { box: string; id: string }) => {
  const [owner] = await db
    .select({ ownerId: campaign.ownerId })
    .from(campaign)
    .where(eq(campaign.id, id))
    .limit(1);

  const [boxes, payees] = await Promise.all([
    owner
      ? db
          .select({ account: campaign.account })
          .from(campaign)
          .where(eq(campaign.ownerId, owner.ownerId))
      : Promise.resolve<Array<{ account: string }>>([]),
    db
      .select({ address: campaignPayee.address })
      .from(campaignPayee)
      .where(eq(campaignPayee.campaignId, id)),
  ]);

  return new Set([box, ...boxes.map((row) => row.account), ...payees.map((row) => row.address)]);
};

// A short secret can be searched for offline from a public condition, so it counts as unset.
const MIN_SECRET_LENGTH = 32;

const matchSecret = () => {
  const secret = env.MATCH_SECRET;

  return secret && secret.length >= MIN_SECRET_LENGTH ? secret : undefined;
};

type ReleaseRow = Pick<typeof matchRelease.$inferSelect, 'escrow' | 'gift'>;

// Which of `gifts` an answer was already handed out for (and for which escrow), and the escrows claimed in the last
// CLAIM_STALE_MS. `count` + `sponsor`: fresh slots and their conditions for one Batch of EscrowCreate. Conditions are
// public anyway; only the fulfillments need the secret. How many units were released is read from the ledger
// (`countMatchReleases`): a claim here may never have been finished.
export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const [used, takenRows] = await Promise.all([
    query.gifts?.length
      ? db
          .select({ escrow: matchRelease.escrow, gift: matchRelease.gift })
          .from(matchRelease)
          .where(inArray(matchRelease.gift, query.gifts))
      : Promise.resolve<Array<ReleaseRow>>([]),
    db
      .select({ escrow: matchEscrow.escrow })
      .from(matchEscrow)
      .where(
        and(
          eq(matchEscrow.campaign, query.campaign),
          gte(matchEscrow.createdAt, new Date(Date.now() - CLAIM_STALE_MS)),
        ),
      )
      .limit(200),
  ]);

  const taken = takenRows.map((row) => row.escrow);
  const secret = matchSecret();

  if (!query.sponsor || !query.count || !secret) {
    return { configured: Boolean(secret), slots: [], taken, used };
  }

  const sponsor = query.sponsor;
  const box = await boxOf(query.campaign);

  if (!box) {
    return c.json({ error: 'unknown_campaign' }, 404);
  }

  // The ledger refuses a donor's EscrowFinish into a box that requires deposit authorization (tecNO_PERMISSION), so
  // every unit would only wait to go back to the sponsor.
  let depositAuth: boolean;

  try {
    const info = await serverClient(env.XRPL_NETWORK).request('account_info', {
      account: box,
      ledger_index: 'validated',
    });

    depositAuth = v.parse(accountFlags, info).account_flags.depositAuth;
  } catch {
    return c.json({ error: 'unavailable' }, 503);
  }

  if (depositAuth) {
    return c.json({ error: 'deposit_auth' }, 409);
  }

  const slots = await Promise.all(
    Array.from({ length: query.count }, async () => {
      const slot = newSlot();
      const { condition } = await matchKeys(secret, { campaign: query.campaign, slot, sponsor });

      return { condition, slot };
    }),
  );

  return { configured: true, slots, taken, used };
});

// An answer handed out more than CLAIM_STALE_MS ago, whose escrow the ledger still holds, was never used (the donor
// closed the prompt or went offline): the escrow is free for the next asker. A finished escrow is gone from the
// ledger, and an unreachable node proves nothing, so both leave the claim as it is.
// The gifts stay bound to that escrow: the first holder can still finish it with the answer they kept, so a gift
// freed here could open a second escrow while the first is still open.
const freeStaleClaim = async (
  client: RpcClient,
  { owner, sequence }: { owner: string; sequence: number },
) => {
  const key = escrowKey(owner, sequence);
  const cutoff = new Date(Date.now() - CLAIM_STALE_MS);
  const [stale] = await db
    .select({ escrow: matchEscrow.escrow })
    .from(matchEscrow)
    .where(and(eq(matchEscrow.escrow, key), lt(matchEscrow.createdAt, cutoff)));

  if (!stale) {
    return;
  }

  const onLedger = await client
    .request('ledger_entry', {
      escrow: { owner, seq: sequence },
      ledger_index: 'validated',
    })
    .then(() => true)
    .catch(() => false);

  if (onLedger) {
    await db
      .delete(matchEscrow)
      .where(and(eq(matchEscrow.escrow, key), lt(matchEscrow.createdAt, cutoff)));
  }
};

const failure = v.object({ cause: v.optional(v.unknown()), message: v.string() });

// SQLite and D1 name the broken rule in the message, and drizzle wraps the driver's error as `cause`. Read by shape
// rather than `instanceof Error`: the driver's error can come from another realm (node:sqlite under the test
// runner's VM pool), where `instanceof` is false and a taken gift would answer 503 instead of 409.
const isUniqueViolation = ({ cause, message }: v.InferOutput<typeof failure>): boolean => {
  if (/UNIQUE constraint failed/i.test(message)) {
    return true;
  }

  const inner = v.safeParse(failure, cause);

  return inner.success && isUniqueViolation(inner.output);
};

/**
 * Hands out the fulfillment of one sponsor escrow for one donor's gifts, after the ledger shows both: the escrow was
 * made for this box with a slot this secret derives, and the gifts are validated XRP payments to the box, from one
 * donor, adding up to at least its unit.
 */
export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const secret = matchSecret();

  if (!secret) {
    return c.json({ error: 'not_configured' }, 503);
  }

  const box = await boxOf(body.campaign);

  if (!box) {
    return c.json({ error: 'unknown_campaign' }, 404);
  }

  const client = serverClient(env.XRPL_NETWORK);
  // The preset node forgets a testnet transaction after about two hours; the escrow and its gifts can be older.
  const history = historyClient(env.XRPL_NETWORK);

  let rawNode: { node: unknown } | null = null;

  try {
    rawNode = await client.request<{ node: unknown }>('ledger_entry', {
      escrow: { owner: body.owner, seq: body.sequence },
      ledger_index: 'validated',
    });
  } catch (error) {
    if (!(error instanceof Error && isEntryMissing(error))) {
      return c.json({ error: 'unavailable' }, 503);
    }
  }

  const node = rawNode ? v.safeParse(escrowEntry, rawNode.node) : null;

  if (!node?.success || node.output.Destination !== box || node.output.Account !== body.owner) {
    return c.json({ error: 'not_a_match_escrow' }, 422);
  }

  const escrow = node.output;

  // No answer for a unit the ledger is about to stop letting anyone open: the gifts stay unspent.
  if (tooLateToFinish(escrow.CancelAfter, Date.now() / 1000)) {
    return c.json({ error: 'expired' }, 422);
  }

  let created: TxJson | null = null;

  try {
    created = await history.request<TxJson>('tx', { transaction: escrow.PreviousTxnID });
  } catch (error) {
    if (!isTxNotFound(error)) {
      return c.json({ error: 'unavailable' }, 503);
    }
  }

  const slot = created ? readMemo(txOf(created), 'match', matchCreateMemo) : null;

  if (!slot || slot.campaign !== body.campaign || slot.unit !== escrow.Amount) {
    return c.json({ error: 'not_a_match_escrow' }, 422);
  }

  const keys = await matchKeys(secret, {
    campaign: body.campaign,
    slot: slot.slot,
    sponsor: body.owner,
  });

  if (keys.condition !== escrow.Condition.toUpperCase()) {
    return c.json({ error: 'not_a_match_escrow' }, 422);
  }

  const answers = await Promise.all(
    body.gifts.map((hash) =>
      history.request<TxJson>('tx', { transaction: hash }).catch(() => null),
    ),
  );

  const read = answers.map((answer) =>
    answer ? readGift(answer, box) : { refusal: 'not_validated' as const },
  );

  const unreadable = read.find((item) => item.refusal);
  const gifts = read.flatMap((item) => (item.gift ? [item.gift] : []));

  // The unit's creation date, which only a validated transaction has; without it nothing can be shown to follow it.
  const lockedAt = dateOfTx(created ?? {});

  if (lockedAt === null) {
    return c.json({ error: 'not_a_match_escrow' }, 422);
  }

  const refusal =
    unreadable?.refusal ??
    giftsRefusal(
      gifts,
      BigInt(escrow.Amount),
      await organizersOf({ box, id: body.campaign }),
      lockedAt,
    );

  if (refusal) {
    return c.json({ error: refusal }, 422);
  }

  const key = escrowKey(body.owner, body.sequence);
  const createdAt = new Date();

  await freeStaleClaim(client, { owner: body.owner, sequence: body.sequence });

  try {
    // One batch, so it is all of it or none: a gift already used elsewhere, or an escrow already opened, fails it.
    await db.batch([
      db.insert(matchEscrow).values({ campaign: body.campaign, createdAt, escrow: key }),
      db.insert(matchRelease).values(body.gifts.map((gift) => ({ createdAt, escrow: key, gift }))),
    ]);
  } catch (error) {
    // Only a broken unique key says the gift or the escrow is taken. Any other failure (a D1 hiccup) proves nothing:
    // 503 so the donor can ask again, instead of reading rows that may not be there and refusing with 409.
    const failed = v.safeParse(failure, error);

    if (!(failed.success && isUniqueViolation(failed.output))) {
      return c.json({ error: 'unavailable' }, 503);
    }

    // The same escrow asking again for the same gifts (a lost answer) gets the same fulfillment; anything else is
    // refused. Scope to the active claim's `createdAt` so gifts left behind by an earlier freed stale claim do not
    // poison the current holder's idempotent retry.
    const [active] = await db
      .select({ createdAt: matchEscrow.createdAt })
      .from(matchEscrow)
      .where(eq(matchEscrow.escrow, key));

    const rows = active
      ? await db
          .select({ gift: matchRelease.gift })
          .from(matchRelease)
          .where(and(eq(matchRelease.escrow, key), eq(matchRelease.createdAt, active.createdAt)))
      : [];

    const same =
      rows.length === body.gifts.length &&
      body.gifts.every((gift) => rows.some((row) => row.gift === gift));

    if (!same) {
      return c.json({ error: 'already_matched' }, 409);
    }
  }

  return { fulfillment: keys.fulfillment };
});
