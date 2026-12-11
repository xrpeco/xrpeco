import * as v from 'valibot';
import type { TxJson } from 'xrp-dev/codec';
import { bytesToHex } from 'xrp-dev/crypto';
import { conditionOf } from '../xrpl/condition.ts';
import { escrowCreateTx, escrowFinishTx, type Escrow } from '../xrpl/escrow.ts';
import type { AccountTxEntry } from '../xrpl/ledger.ts';
import { memo, readMemo } from '../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';
import { dropsString } from '../xrpl/schemas.ts';

// Matching gifts (docs/transactions.md): a sponsor locks the match in many small conditional escrows to one donation
// box. The server keeps no account key, only the secret its fulfillments are derived from, and hands one out per
// validated gift. The escrow's Destination is fixed at creation, so a leaked secret can only release early, never
// elsewhere; what is never released goes back to the sponsor after CancelAfter.

type MatchSlot = { campaign: string; slot: string; sponsor: string };

/** What every match EscrowCreate carries: the box it was meant for, its size in drops, and its random slot. */
export const matchCreateMemo = v.object({
  campaign: v.string(),
  slot: v.pipe(v.string(), v.regex(/^[0-9A-F]{16}$/)),
  unit: v.pipe(v.string(), v.regex(/^\d+$/)),
});

/** How many gift hashes one release can cite and still keep its memo under 1 KB. */
export const MATCH_GIFTS_MAX = 12;

/** What every match EscrowFinish carries: the hashes of the gifts it matches (one, or several small ones together). */
export const matchFinishMemo = v.object({
  gifts: v.pipe(
    v.array(v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/))),
    v.minLength(1),
    v.maxLength(MATCH_GIFTS_MAX),
  ),
});

// Random rather than counted, so two sponsor sessions can never be handed the same condition: a repeated condition
// would let the first release reveal the key to the second escrow.
export const newSlot = () => bytesToHex(crypto.getRandomValues(new Uint8Array(8)));

const encoder = new TextEncoder();

const preimage = async (secret: string, { campaign, slot, sponsor }: MatchSlot) => {
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(secret),
    { hash: 'SHA-256', name: 'HMAC' },
    false,
    ['sign'],
  );

  const mac = await crypto.subtle.sign(
    'HMAC',
    key,
    encoder.encode(`xrp.eco/match\n${campaign}\n${sponsor}\n${slot}`),
  );

  return new Uint8Array(mac);
};

/** The condition the sponsor locks with and the fulfillment that opens it; only the secret's holder can make them. */
export const matchKeys = async (secret: string, ref: MatchSlot) =>
  conditionOf(await preimage(secret, ref));

export const matchEscrowTx = ({
  box,
  campaign,
  cancelAfter,
  condition,
  now,
  slot,
  sponsor,
  unitDrops,
}: MatchSlot & {
  box: string;
  cancelAfter: Date;
  condition: string;
  now: Date;
  unitDrops: bigint;
}): TxJson =>
  escrowCreateTx({
    account: sponsor,
    condition,
    destination: box,
    drops: unitDrops,
    memos: [memo('match', { campaign, slot, unit: String(unitDrops) })],
    now,
    termSeconds: Math.floor((cancelAfter.getTime() - now.getTime()) / 1000),
  });

/** Opens one match escrow and names the gifts it matches, so anyone can pair each release with its donations. */
export const matchFinishTx = (
  submitter: string,
  escrow: Pick<Escrow, 'Account' | 'Condition' | 'sequence'>,
  fulfillment: string,
  gifts: ReadonlyArray<string>,
): TxJson => ({
  ...escrowFinishTx(submitter, escrow, fulfillment),
  Memos: [memo('match', { gifts })],
});

const releasedToBox = v.object({
  DeletedNode: v.object({
    FinalFields: v.object({ Destination: v.string() }),
    LedgerEntryType: v.literal('Escrow'),
  }),
});

/** How many sponsor units the ledger shows released into `box`: its validated match EscrowFinishes, from its account_tx. */
export const countMatchReleases = (entries: ReadonlyArray<AccountTxEntry>, box: string) =>
  entries.filter((entry) => {
    const tx = entry.tx_json ?? entry.tx;
    const meta = typeof entry.meta === 'object' ? entry.meta : undefined;

    return (
      entry.validated === true &&
      meta?.TransactionResult === 'tesSUCCESS' &&
      tx?.TransactionType === 'EscrowFinish' &&
      readMemo(tx, 'match', matchFinishMemo) !== null &&
      (meta.AffectedNodes ?? []).some((node) => {
        const parsed = v.safeParse(releasedToBox, node);

        return parsed.success && parsed.output.DeletedNode.FinalFields.Destination === box;
      })
    );
  }).length;

type GiftRefusal =
  | 'before_escrow'
  | 'mixed_donors'
  | 'not_validated'
  | 'not_xrp_payment'
  | 'organizer_gift'
  | 'too_small'
  | 'wrong_box';

const v2Answer = v.object({ tx_json: v.optional(v.looseObject({})) });

/** The transaction of a `tx` answer: API v2 nests it in `tx_json`, v1 returns it at the top level. */
export const txOf = (answer: TxJson): TxJson => {
  const parsed = v.safeParse(v2Answer, answer);

  return parsed.success && parsed.output.tx_json ? parsed.output.tx_json : answer;
};

const dated = v.object({ date: v.optional(v.number()) });

/** When a transaction closed (Ripple time): v2 puts `date` at the top of a `tx` answer, v1 inside the transaction. */
export const dateOfTx = (answer: TxJson): number | null => {
  const inner = v.safeParse(dated, txOf(answer));
  const outer = v.safeParse(dated, answer);

  return (
    (inner.success ? inner.output.date : undefined) ??
    (outer.success ? outer.output.date : undefined) ??
    null
  );
};

const giftAnswer = v.object({
  meta: v.object({
    delivered_amount: v.optional(v.union([dropsString, v.looseObject({})])),
    TransactionResult: v.string(),
  }),
  validated: v.optional(v.boolean()),
});

const giftFields = v.object({
  Account: v.string(),
  Destination: v.string(),
  TransactionType: v.string(),
});

export type Gift = { date: number | null; drops: bigint; from: string };

/**
 * What a `tx` answer gave the box, or why it counts for nothing: a validated, successful XRP Payment to the box.
 * delivered_amount, not Amount, so a partial payment counts only what arrived.
 */
export const readGift = (
  answer: TxJson,
  box: string,
): { gift: Gift; refusal?: undefined } | { gift?: undefined; refusal: GiftRefusal } => {
  const parsed = v.safeParse(giftAnswer, answer);

  if (!parsed.success || parsed.output.validated !== true) {
    return { refusal: 'not_validated' };
  }

  const fields = v.safeParse(giftFields, txOf(answer));
  const delivered = v.safeParse(dropsString, parsed.output.meta.delivered_amount);

  if (
    !fields.success ||
    fields.output.TransactionType !== 'Payment' ||
    parsed.output.meta.TransactionResult !== 'tesSUCCESS' ||
    !delivered.success
  ) {
    return { refusal: 'not_xrp_payment' };
  }

  if (fields.output.Destination !== box) {
    return { refusal: 'wrong_box' };
  }

  return {
    gift: { date: dateOfTx(answer), drops: BigInt(delivered.output), from: fields.output.Account },
  };
};

/**
 * Why these gifts together cannot open an escrow of `unitDrops`, or null: one donor, adding up to at least a unit. A
 * gift from one of the `organizers` (the box, its organizer's other boxes and payees) is the organizer paying
 * themselves, which the ledger cannot tell from a donation, so it never earns a match.
 */
export const giftsRefusal = (
  gifts: ReadonlyArray<Gift>,
  unitDrops: bigint,
  organizers: ReadonlySet<string> = new Set(),
  minGiftDateRipple?: number,
): GiftRefusal | null => {
  if (gifts.some((gift) => organizers.has(gift.from))) {
    return 'organizer_gift';
  }

  // A gift made before the sponsor locked this unit was not made for the match. Ripple time; a gift with no date
  // cannot show it, so it does not count.
  if (
    minGiftDateRipple !== undefined &&
    gifts.some((gift) => (gift.date ?? 0) < minGiftDateRipple)
  ) {
    return 'before_escrow';
  }

  if (new Set(gifts.map((gift) => gift.from)).size > 1) {
    return 'mixed_donors';
  }

  const total = gifts.reduce((sum, gift) => sum + gift.drops, 0n);

  return gifts.length === 0 || total < unitDrops ? 'too_small' : null;
};

/**
 * The fewest of a donor's unused gifts that add up to one unit, largest first, within what one release can cite; null
 * when even the biggest MATCH_GIFTS_MAX gifts fall short.
 */
export const pickGifts = <T extends { drops: bigint }>(
  unused: ReadonlyArray<T>,
  unitDrops: bigint,
): Array<T> | null => {
  const picked: Array<T> = [];
  let total = 0n;

  for (const gift of unused.toSorted((a, b) =>
    a.drops < b.drops ? 1 : a.drops > b.drops ? -1 : 0,
  )) {
    if (picked.length === MATCH_GIFTS_MAX) {
      break;
    }

    picked.push(gift);
    total += gift.drops;

    if (total >= unitDrops) {
      return picked;
    }
  }

  return null;
};

/**
 * The ledger refuses an EscrowFinish once the parent ledger closes past CancelAfter, and the donor still has to
 * sign. An escrow that close to its end gets no answer, so no gift is spent on a unit nobody can open.
 */
const FINISH_MARGIN_SECONDS = 120;

export const tooLateToFinish = (cancelAfterRipple: number | undefined, nowUnix: number) =>
  cancelAfterRipple === undefined ||
  nowUnix + FINISH_MARGIN_SECONDS >= cancelAfterRipple + RIPPLE_EPOCH;

/** An answer handed out whose EscrowFinish never reached the ledger frees its escrow and gifts after this long. */
export const CLAIM_STALE_MS = 10 * 60_000;

export const escrowKey = (owner: string, sequence: number) => `${owner}:${sequence}`;

type UsedGift = { escrow: string; gift: string };

/**
 * The sponsor unit the visitor can open next, with the gifts to cite. First, an escrow the visitor already asked an
 * answer for (the passkey prompt was closed, the page reloaded): the same gifts finish it. Then the first free unit
 * that the visitor's unused gifts can open. `taken` are escrows another donor claimed a moment ago.
 */
export const nextRelease = <
  E extends { Account: string; sequence: number },
  G extends { drops: bigint; hash: string },
>(
  open: ReadonlyArray<E>,
  dropsOf: (escrow: E) => bigint,
  mine: ReadonlyArray<G>,
  used: ReadonlyArray<UsedGift>,
  taken: ReadonlyArray<string>,
): { escrow: E; picked: Array<G> } | null => {
  const byHash = new Map(mine.map((gift) => [gift.hash.toUpperCase(), gift]));
  const spent = new Set(used.map((row) => row.gift));
  const fresh = mine.filter((gift) => !spent.has(gift.hash.toUpperCase()));
  const claimed = new Set([...used.map((row) => row.escrow), ...taken]);

  for (const escrow of open) {
    const pending = used.filter((row) => row.escrow === escrowKey(escrow.Account, escrow.sequence));
    const picked = pending.flatMap((row) => byHash.get(row.gift) ?? []);

    if (pending.length > 0 && picked.length === pending.length) {
      return { escrow, picked };
    }
  }

  for (const escrow of open) {
    if (claimed.has(escrowKey(escrow.Account, escrow.sequence))) {
      continue;
    }

    const picked = pickGifts(fresh, dropsOf(escrow));

    if (picked) {
      return { escrow, picked };
    }
  }

  return null;
};
