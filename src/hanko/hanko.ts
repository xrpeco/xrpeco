import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { CampaignKind } from '../../db/schema.ts';
import { isMissing } from '../xrpl/account.ts';
import { RLUSD_TESTNET_ISSUER } from '../xrpl/escrow.ts';
import { type AccountTxEntry, dateOf, MAX_PAGES, toFlows } from '../xrpl/ledger.ts';
import { escrowMicro, toRlusdFlows } from '../xrpl/rlusd.ts';
import { dropsString } from '../xrpl/schemas.ts';

export type BookCampaign = {
  account: string;
  /** When the box opened; earlier transfers (the organizer's own funding) are not offerings, as in giftsSince. */
  createdAt: Date | number | string;
  id: string;
  kind: CampaignKind;
  prefecture: string | null;
  title: string;
};

export type GiftCurrency = 'RLUSD' | 'XRP';
export type GiftState = 'arrived' | 'held' | 'released' | 'returned';

export type StateSummary = {
  count: number;
  drops: bigint;
  micro: bigint;
};

export type StampStates = {
  arrived: StateSummary;
  held: StateSummary;
  released: StateSummary;
  returned: StateSummary;
};

type EscrowTxFields = {
  OfferSequence?: number;
  Owner?: string;
};

export type HankoTxEntry = Omit<AccountTxEntry, 'tx' | 'tx_json'> & {
  tx?: NonNullable<AccountTxEntry['tx']> & EscrowTxFields;
  tx_json?: NonNullable<AccountTxEntry['tx_json']> & EscrowTxFields;
};

export type Crane = {
  currency?: GiftCurrency;
  date: number | null;
  drops: bigint;
  hash: string;
  micro?: bigint;
  offerSequence?: number;
  settleHash?: string | null;
  state?: GiftState;
};

type Offering = Required<Pick<Crane, 'currency' | 'date' | 'drops' | 'hash' | 'micro' | 'state'>> &
  Pick<Crane, 'offerSequence' | 'settleHash'> & {
    to: string;
  };

export type Stamp<C extends BookCampaign = BookCampaign> = {
  campaign: C;
  count: number;
  /** The donor's own cranes for this box, one per gift, oldest first. */
  cranes: [Crane, ...Array<Crane>];
  /** Active XRP total (arrived + held + released; returned escrows stay in `states.returned`). */
  drops: bigint;
  first: { date: number | null; hash: string };
  /** Active RLUSD total in millionths, kept strictly separate from XRP `drops`. */
  rlusdMicro?: bigint;
  /** Per-state breakdown from the ledger (arrived payments; held/released/returned SONAE escrows). */
  states?: StampStates;
};

const emptySummary = (): StateSummary => ({ count: 0, drops: 0n, micro: 0n });

export const emptyStampStates = (): StampStates => ({
  arrived: emptySummary(),
  held: emptySummary(),
  released: emptySummary(),
  returned: emptySummary(),
});

/** Always returns a populated StampStates even for stamps built by `stampOf` without `states`. */
export const stampStatesOf = (stamp: Stamp): StampStates =>
  stamp.states ?? {
    arrived: { count: stamp.count, drops: stamp.drops, micro: stamp.rlusdMicro ?? 0n },
    held: emptySummary(),
    released: emptySummary(),
    returned: emptySummary(),
  };

const memos = v.array(
  v.object({
    Memo: v.optional(v.partial(v.object({ MemoData: v.string(), MemoType: v.string() }))),
  }),
);

// Superset of `accountTxEntry` that keeps `Owner` and `OfferSequence` on EscrowFinish/EscrowCancel.
const hankoTxFields = v.object({
  Account: v.optional(v.string()),
  Amount: v.optional(v.union([v.string(), v.looseObject({})])),
  CredentialType: v.optional(v.string()),
  date: v.optional(v.number()),
  Destination: v.optional(v.string()),
  DestinationTag: v.optional(v.number()),
  hash: v.optional(v.string()),
  Holder: v.optional(v.string()),
  ledger_index: v.optional(v.number()),
  Memos: v.optional(memos),
  OfferSequence: v.optional(v.number()),
  Owner: v.optional(v.string()),
  Sequence: v.optional(v.number()),
  SourceTag: v.optional(v.number()),
  Subject: v.optional(v.string()),
  TicketSequence: v.optional(v.number()),
  TransactionType: v.optional(v.string()),
  URI: v.optional(v.string()),
});

const hankoTxEntry = v.object({
  close_time_iso: v.optional(v.string()),
  hash: v.optional(v.string()),
  ledger_index: v.optional(v.number()),
  meta: v.optional(
    v.union([
      v.object({
        AffectedNodes: v.optional(v.array(v.looseObject({}))),
        delivered_amount: v.optional(v.union([dropsString, v.looseObject({})])),
        TransactionResult: v.string(),
      }),
      v.string(),
    ]),
  ),
  tx: v.optional(hankoTxFields),
  tx_json: v.optional(hankoTxFields),
  validated: v.optional(v.boolean()),
});

const hankoTxPage = v.object({
  marker: v.optional(v.unknown()),
  transactions: v.array(hankoTxEntry),
});

/**
 * Reads an account's `account_tx` history preserving `Owner` and `OfferSequence` for escrow settlement matching, up to
 * `MAX_PAGES` pages. `complete` is false when older entries were left unread.
 */
export const readHankoHistory = async (
  client: RpcClient,
  account: string,
): Promise<{ complete: boolean; entries: Array<HankoTxEntry> }> => {
  const entries: Array<HankoTxEntry> = [];
  let marker: unknown;

  try {
    for (let page = 0; page < MAX_PAGES; page++) {
      const result = v.parse(
        hankoTxPage,
        await client.request('account_tx', { account, limit: 200, marker }),
      );

      entries.push(...result.transactions);
      marker = result.marker;

      if (marker === undefined) {
        break;
      }
    }
  } catch (error) {
    if (error instanceof Error && isMissing(error)) {
      return { complete: true, entries: [] };
    }

    throw error;
  }

  return { complete: marker === undefined, entries };
};

/** `whole` refuses a history longer than `MAX_PAGES` pages: a stamp pinned for good must not count part of it. */
export const readHankoTx = async (
  client: RpcClient,
  account: string,
  whole = false,
): Promise<Array<HankoTxEntry>> => {
  const { complete, entries } = await readHankoHistory(client, account);

  if (whole && !complete) {
    throw new Error(`History is longer than ${MAX_PAGES * 200} transactions.`);
  }

  return entries;
};

const issuedAmount = v.object({
  currency: v.string(),
  issuer: v.string(),
  value: v.string(),
});

const lockedEscrow = v.object({
  CreatedNode: v.object({
    LedgerEntryType: v.literal('Escrow'),
    NewFields: v.object({
      Account: v.string(),
      Amount: v.union([dropsString, issuedAmount]),
      Destination: v.string(),
      Sequence: v.optional(v.number()),
    }),
  }),
});

const settled = v.object({
  AffectedNodes: v.optional(v.array(v.unknown())),
  TransactionResult: v.literal('tesSUCCESS'),
});

type EscrowSettlement = {
  settleHash: string;
  state: 'released' | 'returned';
};

const escrowKey = (owner: string, sequence: number) => `${owner}:${sequence}`;

const collectEscrowSettlements = (
  entries: ReadonlyArray<HankoTxEntry>,
): Map<string, EscrowSettlement> => {
  const settlements = new Map<string, EscrowSettlement>();

  for (const entry of entries) {
    const tx = entry.tx_json ?? entry.tx;
    const hash = entry.hash ?? tx?.hash;

    if (
      hash === undefined ||
      entry.validated !== true ||
      !v.is(settled, entry.meta) ||
      (tx?.TransactionType !== 'EscrowFinish' && tx?.TransactionType !== 'EscrowCancel') ||
      tx.Owner === undefined ||
      tx.OfferSequence === undefined
    ) {
      continue;
    }

    settlements.set(escrowKey(tx.Owner, tx.OfferSequence), {
      settleHash: hash,
      state: tx.TransactionType === 'EscrowFinish' ? 'released' : 'returned',
    });
  }

  return settlements;
};

// A disaster-fund gift is an EscrowCreate, not a Payment; the escrow it creates names giver, amount and box.
const escrowOfferings = (
  address: string,
  entry: HankoTxEntry,
  settlements: ReadonlyMap<string, EscrowSettlement>,
  issuer: string | null,
): Array<Offering> => {
  const tx = entry.tx_json ?? entry.tx;
  const hash = entry.hash ?? tx?.hash;

  if (
    hash === undefined ||
    tx?.TransactionType !== 'EscrowCreate' ||
    entry.validated !== true ||
    !v.is(settled, entry.meta)
  ) {
    return [];
  }

  // Same time rule as toFlows: the ledger close time, so a book cannot be backdated.
  const date = dateOf(entry.close_time_iso, tx.date);
  const txSequence =
    tx.Sequence === 0 && tx.TicketSequence !== undefined
      ? tx.TicketSequence
      : (tx.Sequence ?? tx.TicketSequence);

  return (entry.meta.AffectedNodes ?? []).flatMap((node): Array<Offering> => {
    const escrow = v.safeParse(lockedEscrow, node);

    if (
      !escrow.success ||
      escrow.output.CreatedNode.NewFields.Account !== address ||
      escrow.output.CreatedNode.NewFields.Destination === address
    ) {
      return [];
    }

    const { Amount, Destination, Sequence } = escrow.output.CreatedNode.NewFields;
    const offerSequence = txSequence ?? Sequence;
    const settlement =
      offerSequence === undefined ? undefined : settlements.get(escrowKey(address, offerSequence));

    let offering: Offering;

    if (typeof Amount === 'string') {
      const drops = BigInt(Amount);

      if (drops <= 0n) {
        return [];
      }

      offering = {
        currency: 'XRP',
        date,
        drops,
        hash,
        micro: 0n,
        state: settlement?.state ?? 'held',
        to: Destination,
      };
    } else {
      const micro = issuer === null ? 0n : escrowMicro(Amount, issuer);

      if (micro <= 0n) {
        return [];
      }

      offering = {
        currency: 'RLUSD',
        date,
        drops: 0n,
        hash,
        micro,
        state: settlement?.state ?? 'held',
        to: Destination,
      };
    }

    if (offerSequence !== undefined) {
      offering.offerSequence = offerSequence;
    }

    if (settlement) {
      offering.settleHash = settlement.settleHash;
    }

    return [offering];
  });
};

// Reads RLUSD Payment gifts via `toRlusdFlows`: prefers the box's incoming RippleState change (covers both plain and
// cross-currency XRP->RLUSD gifts without double counting) and falls back to the donor's outgoing line change.
const rlusdPaymentOfferings = <C extends BookCampaign>(
  address: string,
  paymentEntries: ReadonlyArray<HankoTxEntry>,
  byAccount: ReadonlyMap<string, C>,
  issuer: string | null,
): Array<Offering> => {
  if (issuer === null) {
    return [];
  }

  const offerings: Array<Offering> = [];

  for (const entry of paymentEntries) {
    const tx = entry.tx_json ?? entry.tx;

    if (tx?.Account !== address || !tx.Destination) {
      continue;
    }

    const target = byAccount.get(tx.Destination);

    if (!target) {
      continue;
    }

    const arrived =
      toRlusdFlows(target.account, [entry], issuer).find(
        (flow) => flow.direction === 'in' && flow.counterparty === address,
      ) ??
      toRlusdFlows(address, [entry], issuer).find(
        (flow) => flow.direction === 'out' && flow.counterparty === target.account,
      );

    if (!arrived) {
      continue;
    }

    offerings.push({
      currency: 'RLUSD',
      date: arrived.closedAt,
      drops: 0n,
      hash: arrived.hash,
      micro: arrived.micro,
      state: 'arrived',
      to: target.account,
    });
  }

  return offerings;
};

/** One stamp per donation box the address gave to, in the order it first gave. */
export const hanko = <C extends BookCampaign>(
  address: string,
  entries: ReadonlyArray<HankoTxEntry>,
  campaigns: ReadonlyArray<C>,
  options?: { rlusdIssuer?: string | null },
): Array<Stamp<C>> => {
  const byAccount = new Map(campaigns.map((campaign) => [campaign.account, campaign]));
  const issuer = options?.rlusdIssuer === undefined ? RLUSD_TESTNET_ISSUER : options.rlusdIssuer;
  const settlements = collectEscrowSettlements(entries);

  // Pass only Payment entries to `toFlows` so released SONAE escrows are tracked once via EscrowCreate + EscrowFinish.
  const paymentEntries = entries.filter(
    (entry) => (entry.tx_json ?? entry.tx)?.TransactionType === 'Payment',
  );

  const offerings: Array<Offering> = [
    ...toFlows(address, paymentEntries)
      .filter((flow) => flow.direction === 'out')
      .map(({ closedAt, counterparty, drops, hash }): Offering => ({
        currency: 'XRP',
        date: closedAt,
        drops,
        hash,
        micro: 0n,
        state: 'arrived',
        to: counterparty,
      })),
    ...rlusdPaymentOfferings(address, paymentEntries, byAccount, issuer),
    ...entries.flatMap((entry) => escrowOfferings(address, entry, settlements, issuer)),
  ];

  const stamps = new Map<string, Stamp<C> & { rlusdMicro: bigint; states: StampStates }>();

  for (const { to, ...crane } of offerings) {
    const campaign = byAccount.get(to);

    // Same rule as giftsSince: only gifts closed on the ledger after the box opened; an undated one cannot be placed.
    if (!campaign || crane.date === null || crane.date < new Date(campaign.createdAt).getTime()) {
      continue;
    }

    const existing = stamps.get(campaign.id);
    const activeDrops = crane.state === 'returned' ? 0n : crane.drops;
    const activeMicro = crane.state === 'returned' ? 0n : crane.micro;

    if (existing) {
      existing.count += 1;
      existing.drops += activeDrops;
      existing.rlusdMicro += activeMicro;
      existing.cranes.push(crane);
      const bucket = existing.states[crane.state];
      bucket.count += 1;
      bucket.drops += crane.drops;
      bucket.micro += crane.micro;
    } else {
      const states = emptyStampStates();
      states[crane.state] = { count: 1, drops: crane.drops, micro: crane.micro };
      stamps.set(campaign.id, {
        campaign,
        count: 1,
        cranes: [crane],
        drops: activeDrops,
        first: { date: crane.date, hash: crane.hash },
        rlusdMicro: activeMicro,
        states,
      });
    }
  }

  for (const stamp of stamps.values()) {
    stamp.cranes.sort((a, b) => (a.date ?? Infinity) - (b.date ?? Infinity));
    const [oldest] = stamp.cranes;
    stamp.first = { date: oldest.date, hash: oldest.hash };
  }

  return [...stamps.values()].toSorted(
    (a, b) => (a.first.date ?? Infinity) - (b.first.date ?? Infinity),
  );
};
