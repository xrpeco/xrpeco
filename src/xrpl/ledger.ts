import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { FlowDirection } from '../../db/schema.ts';
import { hexUtf8, utf8FromHex } from './hex.ts';
import { giftMemo, readMemo } from './meaning.ts';
import { rippleDate } from './rippleTime.ts';
import { dropsString } from './schemas.ts';

const MEMO_TYPE_MSG = hexUtf8('xrp.eco/msg');

// MemoFormat holds a MIME type, so explorers and other wallets show the message as text.
const MEMO_FORMAT_TEXT = hexUtf8('text/plain');
export const MESSAGE_MAX = 80;

export const messageMemo = (text: string) => ({
  Memo: {
    MemoData: hexUtf8(text.slice(0, MESSAGE_MAX)),
    MemoFormat: MEMO_FORMAT_TEXT,
    MemoType: MEMO_TYPE_MSG,
  },
});

export type Flow = {
  counterparty: string;
  /** Ledger close time in Unix ms (converted from close_time_iso or tx.date Ripple seconds). */
  closedAt: number | null;
  direction: FlowDirection;
  drops: bigint;
  hash: string;
  /** Ledger the transaction closed in, when the server said so. */
  ledger?: number;
  message: string | null;
  /** The gift's DestinationTag: what the money is for (GIFT_PURPOSE), when the sender set one. */
  purpose?: number;
  /** The SourceTag, `XRPECO_SOURCE_TAG` for transactions xrpeco built. */
  sourceTag?: number;
};

const memos = v.array(
  v.object({
    Memo: v.optional(v.partial(v.object({ MemoData: v.string(), MemoType: v.string() }))),
  }),
);

const txFields = v.object({
  Account: v.optional(v.string()),
  // An MPT Clawback names its cap in Amount and target in Holder; what it actually took is in meta.AffectedNodes (src/xrpl/voucher.ts returnedToPool).
  Amount: v.optional(v.union([v.string(), v.looseObject({})])),
  CredentialType: v.optional(v.string()),
  date: v.optional(v.number()),
  Destination: v.optional(v.string()),
  DestinationTag: v.optional(v.number()),
  hash: v.optional(v.string()),
  Holder: v.optional(v.string()),
  ledger_index: v.optional(v.number()),
  Memos: v.optional(memos),
  // An escrow is finished or cancelled by its creating transaction's Sequence, or TicketSequence when a ticket sent it.
  Sequence: v.optional(v.number()),
  SourceTag: v.optional(v.number()),
  Subject: v.optional(v.string()),
  TicketSequence: v.optional(v.number()),
  TransactionType: v.optional(v.string()),
  URI: v.optional(v.string()),
});

export const accountTxEntry = v.object({
  close_time_iso: v.optional(v.string()),
  hash: v.optional(v.string()),
  // API v2 puts the ledger index on the entry, v1 inside `tx`.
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
  tx: v.optional(txFields),
  tx_json: v.optional(txFields),
  validated: v.optional(v.boolean()),
});

export type AccountTxEntry = v.InferOutput<typeof accountTxEntry>;

const settledXrp = v.object({
  meta: v.object({ delivered_amount: dropsString, TransactionResult: v.literal('tesSUCCESS') }),
  validated: v.literal(true),
});

const settledEscrowFinish = v.object({
  meta: v.object({
    AffectedNodes: v.array(v.looseObject({})),
    TransactionResult: v.literal('tesSUCCESS'),
  }),
  validated: v.literal(true),
});

// The escrow an EscrowFinish releases is deleted; its final fields name who locked how much for whom.
const releasedEscrow = v.object({
  DeletedNode: v.object({
    FinalFields: v.object({ Account: v.string(), Amount: dropsString, Destination: v.string() }),
    LedgerEntryType: v.literal('Escrow'),
  }),
});

// The note of a gift: xrp.eco/gift/v1 first, then the older plain-text xrp.eco/msg memo that earlier gifts carry.
export const decodeMessage = (list: v.InferOutput<typeof memos> | undefined): string | null => {
  const gift = list ? readMemo({ Memos: list }, 'gift', giftMemo) : null;

  if (gift) {
    return gift.message?.slice(0, MESSAGE_MAX) ?? null;
  }

  const data = list?.find((m) => m.Memo?.MemoType?.toUpperCase() === MEMO_TYPE_MSG)?.Memo?.MemoData;

  return data === undefined ? null : (utf8FromHex(data)?.slice(0, MESSAGE_MAX) ?? null);
};

/** The ledger close time in ms; `close_time_iso` first, else the transaction's Ripple-epoch `date`. */
export const dateOf = (
  iso: string | undefined,
  rippleSeconds: number | undefined,
): number | null => {
  const ms = iso === undefined ? Number.NaN : Date.parse(iso);

  if (!Number.isNaN(ms)) {
    return ms;
  }

  return rippleSeconds === undefined ? null : rippleDate(rippleSeconds).getTime();
};

// XRP moved when an escrow is released: incoming when Destination is this account, outgoing when Account is this account.
// Self-escrows (Account === Destination) neither donate nor pay out, so they are excluded.
const escrowFlows = (
  account: string,
  entry: AccountTxEntry,
  hash: string,
  closedAt: number | null,
  message: string | null,
) => {
  const settled = v.safeParse(settledEscrowFinish, entry);

  if (!settled.success) {
    return [];
  }

  return settled.output.meta.AffectedNodes.flatMap((node): Array<Flow> => {
    const escrow = v.safeParse(releasedEscrow, node);

    if (!escrow.success) {
      return [];
    }

    const { Account, Amount, Destination } = escrow.output.DeletedNode.FinalFields;

    if (Account === Destination) {
      return [];
    }

    if (Destination === account) {
      return [
        { closedAt, counterparty: Account, direction: 'in', drops: BigInt(Amount), hash, message },
      ];
    }

    if (Account === account) {
      return [
        {
          closedAt,
          counterparty: Destination,
          direction: 'out',
          drops: BigInt(Amount),
          hash,
          message,
        },
      ];
    }

    return [];
  });
};

const createdRoot = (account: string) =>
  v.object({
    CreatedNode: v.object({
      LedgerEntryType: v.literal('AccountRoot'),
      NewFields: v.object({ Account: v.literal(account) }),
    }),
  });

const affectedNodes = v.object({ AffectedNodes: v.array(v.looseObject({})) });

// Whether this transaction created `account` on the ledger: its meta has the new AccountRoot.
const createdAccount = (entry: AccountTxEntry, account: string) => {
  const meta = v.safeParse(affectedNodes, entry.meta);

  return meta.success && meta.output.AffectedNodes.some((node) => v.is(createdRoot(account), node));
};

const entryFlows = (
  account: string,
  entry: AccountTxEntry,
  keepActivation: boolean,
): Array<Flow> => {
  const tx = entry.tx_json ?? entry.tx;
  const hash = entry.hash ?? tx?.hash;

  if (!tx || hash === undefined) {
    return [];
  }

  if (tx.TransactionType === 'EscrowFinish') {
    return escrowFlows(
      account,
      entry,
      hash,
      dateOf(entry.close_time_iso, tx.date),
      decodeMessage(tx.Memos),
    );
  }

  const settled = v.safeParse(settledXrp, entry);

  // A payment to oneself (an IOU -> XRP self-conversion, a move between one's own accounts) moves no new money in.
  if (!settled.success || tx.TransactionType !== 'Payment' || tx.Account === tx.Destination) {
    return [];
  }

  const incoming = tx.Destination === account;

  if (!incoming && tx.Account !== account) {
    return [];
  }

  // The payment that opens an account is its activation (the organizer funding the box's reserve), not a gift —
  // unless it carries the xrp.eco/gift/v1 memo (e.g. a first gift to a fresh unfunded sample box). A wallet's own
  // history keeps all activations: it is the money the wallet holds.
  if (
    incoming &&
    !keepActivation &&
    createdAccount(entry, account) &&
    readMemo({ Memos: tx.Memos }, 'gift', giftMemo) === null
  ) {
    return [];
  }

  return [
    {
      closedAt: dateOf(entry.close_time_iso, tx.date),
      counterparty: (incoming ? tx.Account : tx.Destination) ?? '',
      direction: incoming ? 'in' : 'out',
      drops: BigInt(settled.output.meta.delivered_amount),
      hash,
      message: decodeMessage(tx.Memos),
      purpose: tx.DestinationTag,
      sourceTag: tx.SourceTag,
    },
  ];
};

export const toFlows = (
  account: string,
  entries: ReadonlyArray<AccountTxEntry>,
  { keepActivation = false }: { keepActivation?: boolean } = {},
): Array<Flow> =>
  entries.flatMap((entry) => {
    const ledger = entry.ledger_index ?? (entry.tx_json ?? entry.tx)?.ledger_index;

    return entryFlows(account, entry, keepActivation).map((flow) =>
      ledger === undefined ? flow : { ...flow, ledger },
    );
  });

/**
 * The one flow a single payment shows on its receipt. Read from the recipient first; a payment that opened the
 * recipient's account is no gift to it (`entryFlows`), but it is still the sender's payout.
 */
export const paymentFlow = (entry: AccountTxEntry): Flow | undefined => {
  const tx = entry.tx_json ?? entry.tx;

  return (
    (tx?.Destination ? toFlows(tx.Destination, [entry])[0] : undefined) ??
    (tx?.Account ? toFlows(tx.Account, [entry])[0] : undefined)
  );
};

type TrailStop = { count: number; counterparty: string; drops: bigint };

/** Payments in one direction grouped by counterparty, largest first; by default where the money went. */
export const moneyTrail = (
  flows: ReadonlyArray<Flow>,
  direction: Flow['direction'] = 'out',
): Array<TrailStop> => {
  const stops = new Map<string, TrailStop>();

  for (const flow of flows) {
    if (flow.direction === direction) {
      const stop = stops.get(flow.counterparty) ?? {
        count: 0,
        counterparty: flow.counterparty,
        drops: 0n,
      };

      stops.set(flow.counterparty, {
        ...stop,
        count: stop.count + 1,
        drops: stop.drops + flow.drops,
      });
    }
  }

  return [...stops.values()].toSorted((a, b) =>
    a.drops === b.drops ? 0 : a.drops > b.drops ? -1 : 1,
  );
};

export type HistoryPoint = { date: number; paidOut: bigint; received: bigint };

/** Running totals in time order for the chart. Entries without a close time cannot be placed and are left out. */
export const balanceHistory = (flows: ReadonlyArray<Flow>): Array<HistoryPoint> => {
  let received = 0n;
  let paidOut = 0n;

  return flows
    .flatMap((flow) => (flow.closedAt === null ? [] : [{ ...flow, closedAt: flow.closedAt }]))
    .toSorted((a, b) => a.closedAt - b.closedAt)
    .map((flow) => {
      if (flow.direction === 'in') {
        received += flow.drops;
      } else {
        paidOut += flow.drops;
      }

      return { date: flow.closedAt, paidOut, received };
    });
};

export const MAX_PAGES = 10;

export const accountTxPage = v.object({
  // The ledger range the server actually searched; older history may sit outside its window.
  ledger_index_max: v.optional(v.number()),
  ledger_index_min: v.optional(v.number()),
  marker: v.optional(v.unknown()),
  transactions: v.array(accountTxEntry),
});

export const readAccountTx = async (
  client: RpcClient,
  account: string,
  maxPages = MAX_PAGES,
  // Called after each page with everything read so far; `more` is true while the ledger has older entries.
  onPage?: (entries: ReadonlyArray<AccountTxEntry>, more: boolean) => void,
): Promise<Array<AccountTxEntry>> => {
  // ponytail: 2000 entries; only for boxes the server index (src/index) has not reached yet.
  const entries: Array<AccountTxEntry> = [];
  let marker: unknown;

  for (let page = 0; page < maxPages; page++) {
    // JSON.stringify drops `marker: undefined`, so the first request carries no marker.
    const result = v.parse(
      accountTxPage,
      await client.request('account_tx', { account, limit: 200, marker }),
    );

    entries.push(...result.transactions);
    marker = result.marker;
    onPage?.(entries, marker !== undefined);

    if (marker === undefined) {
      break;
    }
  }

  return entries;
};

export const ACCOUNT_TX_MAX = MAX_PAGES * 200;
