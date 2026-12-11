import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { mapLimit } from '../lib/mapLimit.ts';
import { readObjects } from '../xrpl/account.ts';
import { LOOKUP_CONCURRENCY, readEscrows } from '../xrpl/escrow.ts';
import { memo, readMemo } from '../xrpl/meaning.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';
import { dropsString } from '../xrpl/schemas.ts';
import { byHash } from './stats.ts';

// 早い寄付への返金ボーナス: once a disaster fund's deadline has passed and its pledges are settled, a sponsor thanks the
// first donors who pledged early with a Check each. Nothing is automatic and the sponsor holds no donor's money: a Check
// is only a promise the donor cashes with their own passkey, and the ledger fails it if the sponsor cannot pay.

/** The public rule of one box. `deadlineUnix` and `cashByUnix` are Unix seconds. */
type BonusRule = { bonusDrops: bigint; cashByUnix: number; deadlineUnix: number; topN: number };

/** A pledge: an escrow a donor made to the box, with when and in which ledger its EscrowCreate closed. */
export type Pledge = { createdAtUnix: number; donor: string; hash: string; ledger: number };

export type BonusRecipient = { donor: string; hash: string; rank: number };

/**
 * Who earns the bonus: pledges made by the deadline, earliest first (ledger order, then hash inside one ledger, so
 * every reader gets the same order), counting each donor once at their earliest pledge, the first `topN` donors.
 */
export const bonusRecipients = (
  pledges: ReadonlyArray<Pledge>,
  { deadlineUnix, topN }: Pick<BonusRule, 'deadlineUnix' | 'topN'>,
): Array<BonusRecipient> => {
  const seen = new Set<string>();
  const recipients: Array<BonusRecipient> = [];

  const early = pledges
    .filter((pledge) => pledge.createdAtUnix <= deadlineUnix)
    .toSorted((a, b) => a.ledger - b.ledger || byHash(a.hash, b.hash));

  for (const pledge of early) {
    if (recipients.length >= topN) {
      break;
    }

    if (!seen.has(pledge.donor)) {
      seen.add(pledge.donor);
      recipients.push({ donor: pledge.donor, hash: pledge.hash, rank: recipients.length + 1 });
    }
  }

  return recipients;
};

const bonusMemo = v.object({
  box: v.string(),
  pledge: v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/i)),
  rank: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

type BonusMemo = v.InferOutput<typeof bonusMemo>;

/** The sponsor's promise to one donor. The memo names the box, the pledge it rewards and its rank. */
export const bonusCheckTx = ({
  box,
  recipient,
  rule,
  sponsor,
}: {
  box: string;
  recipient: BonusRecipient;
  rule: Pick<BonusRule, 'bonusDrops' | 'cashByUnix'>;
  sponsor: string;
}): TxJson => {
  if (rule.bonusDrops <= 0n) {
    throw new Error('The bonus must be more than zero.');
  }

  return {
    Account: sponsor,
    Destination: recipient.donor,
    Expiration: rule.cashByUnix - RIPPLE_EPOCH,
    Memos: [memo('bonus', { box, pledge: recipient.hash, rank: recipient.rank })],
    SendMax: String(rule.bonusDrops),
    TransactionType: 'CheckCreate',
  };
};

export const checkCashTx = ({
  account,
  checkId,
  drops,
}: {
  account: string;
  checkId: string;
  drops: bigint;
}): TxJson => ({
  Account: account,
  Amount: String(drops),
  CheckID: checkId,
  TransactionType: 'CheckCash',
});

/** Anyone may cancel an expired check; the sponsor's reserve comes back. */
export const checkCancelTx = ({
  account,
  checkId,
}: {
  account: string;
  checkId: string;
}): TxJson => ({ Account: account, CheckID: checkId, TransactionType: 'CheckCancel' });

/** Anyone can audit a check: it is a valid bonus when its pledge is among the box's rule-conforming recipients. */
export const verifyBonus = (
  donor: string,
  bonus: BonusMemo,
  pledges: ReadonlyArray<Pledge>,
  rule: Pick<BonusRule, 'deadlineUnix' | 'topN'>,
): boolean =>
  bonusRecipients(pledges, rule).some(
    (recipient) =>
      recipient.donor === donor &&
      recipient.hash.toUpperCase() === bonus.pledge.toUpperCase() &&
      recipient.rank === bonus.rank,
  );

const created = v.looseObject({
  date: v.optional(v.number()),
  inLedger: v.optional(v.number()),
  ledger_index: v.optional(v.number()),
  tx_json: v.optional(v.looseObject({ date: v.optional(v.number()) })),
});

/** The smallest pledge that counts. The box's condition is public, so without a floor dust escrows from many accounts could take every place. */
export const BONUS_MIN_PLEDGE_DROPS = 1_000_000n;

/** A pledge counts when it is XRP, at least the minimum, and locked with the box's own condition. */
export const countsAsPledge =
  (condition: string) => (escrow: { Amount: unknown; Condition?: string }) => {
    const drops = v.safeParse(dropsString, escrow.Amount);

    return (
      escrow.Condition === condition &&
      drops.success &&
      BigInt(drops.output) >= BONUS_MIN_PLEDGE_DROPS
    );
  };

/**
 * The box's pledges still held (the confirmed ones once the deadline has passed), each with when it was made. A box
 * with no condition has none: any escrow to it could be anyone's.
 * ponytail: one `tx` per held pledge; a box with thousands needs the server index instead.
 */
export const readPledges = async (
  client: RpcClient,
  box: string,
  condition: string | null,
): Promise<Array<Pledge>> => {
  if (condition === null) {
    return [];
  }

  const escrows = await readEscrows(client, box, countsAsPledge(condition));

  return (
    await mapLimit(escrows, LOOKUP_CONCURRENCY, async (escrow): Promise<Pledge | null> => {
      const found = v.parse(
        created,
        await client.request('tx', { transaction: escrow.PreviousTxnID }),
      );

      const date = found.tx_json?.date ?? found.date;
      const ledger = found.ledger_index ?? found.inLedger;

      return date === undefined || ledger === undefined
        ? null
        : {
            createdAtUnix: date + RIPPLE_EPOCH,
            donor: escrow.Account,
            hash: escrow.PreviousTxnID,
            ledger,
          };
    })
  ).flatMap((pledge) => (pledge ? [pledge] : []));
};

const checkEntry = v.object({
  Account: v.string(),
  Destination: v.string(),
  Expiration: v.optional(v.number()),
  index: v.string(),
  PreviousTxnID: v.string(),
  SendMax: v.pipe(v.string(), v.regex(/^\d+$/)),
});

export type BonusCheck = {
  bonus: BonusMemo;
  drops: bigint;
  /** Unix seconds, or null when the check never expires. */
  expiresAtUnix: number | null;
  id: string;
  sponsor: string;
};

const createdTx = v.looseObject({ tx_json: v.optional(v.looseObject({})) });

// A Check object does not keep its memo, so the transaction that created it (its PreviousTxnID, never modified before
// the check is cashed or cancelled) is read for the bonus memo; checks that are not bonuses are ignored.
const bonusChecksOf = async (
  client: RpcClient,
  account: string,
  keep: (check: v.InferOutput<typeof checkEntry>) => boolean,
): Promise<Array<BonusCheck>> => {
  const checks = (await readObjects(client, account, 'check')).flatMap((object) => {
    const parsed = v.safeParse(checkEntry, object);

    return parsed.success && keep(parsed.output) ? [parsed.output] : [];
  });

  return (
    await mapLimit(checks, LOOKUP_CONCURRENCY, async (check): Promise<BonusCheck | null> => {
      const found = v.parse(
        createdTx,
        await client.request('tx', { transaction: check.PreviousTxnID }),
      );

      const bonus = readMemo(found.tx_json ?? found, 'bonus', bonusMemo);

      return bonus
        ? {
            bonus,
            drops: BigInt(check.SendMax),
            expiresAtUnix: check.Expiration === undefined ? null : check.Expiration + RIPPLE_EPOCH,
            id: check.index,
            sponsor: check.Account,
          }
        : null;
    })
  ).flatMap((check) => (check ? [check] : []));
};

/** The bonus checks waiting for `donor`. */
export const readBonusChecks = (client: RpcClient, donor: string) =>
  bonusChecksOf(client, donor, (check) => check.Destination === donor);

export const isCheckExpired = (check: Pick<BonusCheck, 'expiresAtUnix'>, nowUnix: number) =>
  check.expiresAtUnix !== null && check.expiresAtUnix <= nowUnix;

/** The bonus checks `sponsor` has sent that are still on the ledger (uncashed and uncancelled), for every box. */
export const readSentBonusChecks = (client: RpcClient, sponsor: string) =>
  bonusChecksOf(client, sponsor, (check) => check.Account === sponsor);

/**
 * The sponsor's own bonus checks for this box that went uncashed past their expiry. Each still holds an owner reserve
 * on the sponsor's account until it is cancelled.
 */
export const readExpiredBonusChecks = async (
  client: RpcClient,
  sponsor: string,
  box: string,
  nowUnix: number,
): Promise<Array<BonusCheck>> =>
  (await readSentBonusChecks(client, sponsor)).filter(
    (check) => check.bonus.box === box && isCheckExpired(check, nowUnix),
  );
