import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { LedgerFlowRow, RlusdFlowRow } from '../../db/schema.ts';
import { giftsSince, giftStats } from '../campaign/stats.ts';
import { isMissing, readAccount } from '../xrpl/account.ts';
import { accountTxPage, toFlows, type AccountTxEntry, type Flow } from '../xrpl/ledger.ts';
import { type RlusdFlow, toRlusdFlows } from '../xrpl/rlusd.ts';

// Pure parts of the ledger index (crons/ledger.ts), shared by the indexer and the browser's check.

/** The XRP flows of one account_tx page as ledger_flow rows. A flow without a ledger index cannot be placed in
 * the index's range, so it is left for the browser to read. */
export const flowRows = (
  campaignId: string,
  account: string,
  entries: ReadonlyArray<AccountTxEntry>,
) => {
  const seenByHash = new Map<string, number>();

  return toFlows(account, entries).flatMap((flow): Array<LedgerFlowRow> => {
    // drops above 2^53 cannot be held exactly in a JS number, which is what the D1 integer column round-trips.
    if (flow.ledger === undefined || !Number.isSafeInteger(Number(flow.drops))) {
      return [];
    }

    const occurrence = seenByHash.get(flow.hash) ?? 0;
    seenByHash.set(flow.hash, occurrence + 1);

    return [
      {
        campaignId,
        closedAt: flow.closedAt,
        counterparty: flow.counterparty,
        direction: flow.direction,
        drops: Number(flow.drops),
        hash: flow.hash,
        id:
          occurrence === 0
            ? `${campaignId}:${flow.hash}`
            : `${campaignId}:${flow.hash}:${occurrence}`,
        ledger: flow.ledger,
        message: flow.message,
      },
    ];
  });
};

/** A ledger_flow row as fate or D1 return it (drops as a number) back to the parsers' Flow. */
export const rowFlow = (row: Omit<LedgerFlowRow, 'campaignId' | 'id'>): Flow => ({
  closedAt: row.closedAt,
  counterparty: row.counterparty,
  direction: row.direction,
  drops: BigInt(row.drops),
  hash: row.hash,
  ledger: row.ledger,
  message: row.message,
});

/** An rlusd_flow row as fate or D1 return it (micro as a number) back to the parsers' RlusdFlow. */
export const rowRlusdFlow = (row: Omit<RlusdFlowRow, 'campaignId' | 'id'>): RlusdFlow => ({
  closedAt: row.closedAt,
  counterparty: row.counterparty,
  direction: row.direction,
  hash: row.hash,
  ledger: row.ledger,
  message: row.message,
  micro: BigInt(row.micro),
});

/** The RLUSD flows of one account_tx page as rlusd_flow rows. Like flowRows, a flow without a ledger index is left out. */
export const rlusdRows = (
  campaignId: string,
  account: string,
  issuer: string,
  entries: ReadonlyArray<AccountTxEntry>,
): Array<RlusdFlowRow> => {
  const seenByHash = new Map<string, number>();

  return toRlusdFlows(account, entries, issuer).flatMap((flow): Array<RlusdFlowRow> => {
    // A D1 integer column holds what a JS number can name exactly; anything larger is left to the browser's own read.
    if (flow.ledger === undefined || !Number.isSafeInteger(Number(flow.micro))) {
      return [];
    }

    const occurrence = seenByHash.get(flow.hash) ?? 0;
    seenByHash.set(flow.hash, occurrence + 1);

    return [
      {
        campaignId,
        closedAt: flow.closedAt,
        counterparty: flow.counterparty,
        direction: flow.direction,
        hash: flow.hash,
        id:
          occurrence === 0
            ? `${campaignId}:${flow.hash}:rlusd`
            : `${campaignId}:${flow.hash}:rlusd:${occurrence}`,
        ledger: flow.ledger,
        message: flow.message,
        micro: Number(flow.micro),
      },
    ];
  });
};

/** The card's RLUSD figures, with the XRP rule: a gift is an incoming flow closed after the box opened. */
export const summarizeRlusd = (
  openedAt: number,
  rows: ReadonlyArray<Pick<RlusdFlowRow, 'closedAt' | 'direction' | 'micro'>>,
) => {
  const gifts = rows.filter(
    (row) => row.direction === 'in' && row.closedAt !== null && row.closedAt >= openedAt,
  );

  return {
    rlusdGifts: gifts.length,
    rlusdMicro: gifts.reduce((sum, row) => sum + row.micro, 0),
  };
};

/** The card and headline figures, with the page's own rules: gifts count from the opening, payouts all. */
export const summarize = (openedAt: number, flows: ReadonlyArray<Flow>) => {
  const stats = giftStats(giftsSince(flows, openedAt));

  return {
    averageDrops: Number(stats.average),
    donors: stats.donors,
    gifts: stats.count,
    lastGiftAt: stats.last,
    medianDrops: Number(stats.median),
    paidOutDrops: Number(
      flows.reduce((sum, flow) => (flow.direction === 'out' ? sum + flow.drops : sum), 0n),
    ),
    receivedDrops: Number(stats.total),
  };
};

const ledgerOf = (entry: AccountTxEntry | undefined) =>
  entry?.ledger_index ?? (entry?.tx_json ?? entry?.tx)?.ledger_index;

/** Where the index stands after a page read with `forward: true`. With more pages to come, the last ledger may
 * be only partly read, so the next run starts again at that ledger; rows already stored are skipped. */
export const indexedAfter = (indexed: number, page: v.InferOutput<typeof accountTxPage>) => {
  if (page.marker == null) {
    return { done: true, indexed: Math.max(indexed, page.ledger_index_max ?? indexed) };
  }

  const ledger = ledgerOf(page.transactions.at(-1));

  return { done: false, indexed: ledger === undefined ? indexed : Math.max(indexed, ledger - 1) };
};

// A testnet reset restarts the count (22.6M → 31k last time); a lagging node is only a few ledgers behind.
const RESET_GAP = 100_000;

/** Where the next account_tx read starts, given the stored index and the node's validated ledger. Indexed far past
 * the validated ledger means the network was reset: the stored flows name ledgers that no longer exist. A node
 * slightly behind is not a reset; its range starts past its own head and simply finds nothing new yet. */
export const indexCursor = (stored: number | null, validated: number) => {
  const reset = (stored ?? 0) - validated > RESET_GAP;
  const indexed = reset ? 0 : (stored ?? 0);

  return { indexed, ledgerMin: indexed === 0 ? -1 : indexed + 1, reset };
};

export type IndexCheck = {
  /** Flows on the ledger the index has not reached yet (closed after `indexed`). */
  ahead: Array<Flow>;
  /** Flows compared in the range both sides cover. */
  checked: number;
  /** On the ledger but not in the index. */
  missing: Array<string>;
  /** In the index but not on the ledger. */
  unknown: Array<string>;
};

const key = (flow: Flow) => `${flow.hash}:${flow.direction}:${flow.drops}`;

/**
 * Compares the server's rows with the ledger's own answer over the ledgers both cover.
 * `server`: rows loaded so far, newest first; `complete`: the server has no older rows.
 * `ledger`: flows from the newest account_tx page; `from`: the oldest ledger that page fully covers.
 */
export const checkIndex = ({
  complete,
  from,
  indexed,
  ledger,
  server,
}: {
  complete: boolean;
  from: number;
  indexed: number;
  ledger: ReadonlyArray<Flow>;
  server: ReadonlyArray<Flow>;
}): IndexCheck => {
  // The oldest loaded ledger may have more rows on the next page, so it is left out unless all are loaded.
  const oldestLoaded = complete ? 0 : (server.at(-1)?.ledger ?? Number.POSITIVE_INFINITY) + 1;
  const low = Math.max(from, oldestLoaded);

  const inRange = (flow: Flow) =>
    flow.ledger !== undefined && flow.ledger >= low && flow.ledger <= indexed;

  const serverKeys = new Set(server.filter(inRange).map(key));
  const ledgerKeys = new Set(ledger.filter(inRange).map(key));

  return {
    ahead: ledger.filter((flow) => flow.ledger === undefined || flow.ledger > indexed),
    checked: ledgerKeys.size,
    missing: [...ledgerKeys].filter((item) => !serverKeys.has(item)),
    unknown: [...serverKeys].filter((item) => !ledgerKeys.has(item)),
  };
};

const IDLE_SAVE_MS = 10 * 60_000;

/** Whether a box with nothing new needs its `campaign_ledger` row written this tick. `checkedAt` only orders the
 * queue, so while every box fits in one tick (`rotating` false) an idle box is rewritten every 10 minutes, keeping
 * "indexed up to ledger N" fresh without a D1 write per box per tick. With more boxes than one tick reads, each
 * check writes, or the same oldest boxes would be picked forever. */
export const idleSaveDue = (checkedAt: number | null, now: number, rotating: boolean) =>
  rotating || checkedAt === null || now - checkedAt >= IDLE_SAVE_MS;

const ACTIVE_MS = 60 * 60_000;

/**
 * Whether a box is worth an account_info this tick. A box that changed in the last hour, was never read or is not
 * caught up is read every tick; a quiet one every 10 minutes (IDLE_SAVE_MS, when its `checkedAt` is written), so a
 * gift to it shows in the totals up to 10 minutes late instead of 2.
 */
export const readDue = (
  box: {
    changedAt: number | null;
    checkedAt: number | null;
    indexedLedger: number | null;
    lastTx: string | null;
  },
  now: number,
) =>
  // An unfunded box also has indexedLedger 0 and lastTx null: it is not catching up, so it waits for the recheck.
  ((box.indexedLedger ?? 0) > 0 && box.lastTx === null) ||
  box.checkedAt === null ||
  (box.changedAt ?? 0) > now - ACTIVE_MS ||
  now - box.checkedAt >= IDLE_SAVE_MS;

/** The browser's own read for the check: balance and the newest account_tx page (two requests). */
export const readLedgerHead = async (
  client: RpcClient,
  account: string,
  issuer: string | null = null,
) => {
  const [info, page] = await Promise.all([
    readAccount(client, account),
    client
      .request('account_tx', { account, limit: 200 })
      .then((raw) => v.parse(accountTxPage, raw))
      .catch((error: Error) => {
        if (error instanceof Error && isMissing(error)) {
          return { ledger_index_min: 0, marker: undefined, transactions: [] };
        }

        throw error;
      }),
  ]);

  const oldest = ledgerOf(page.transactions.at(-1));

  return {
    balance: info.status === 'active' ? info.balance : 0n,
    flows: toFlows(account, page.transactions),
    // Only this newest page: the server's rlusd_flow rows are not sent to the browser.
    rlusd: issuer ? toRlusdFlows(account, page.transactions, issuer) : [],
    // With older pages left, the oldest ledger on this page may be cut; otherwise the node's history window.
    from:
      page.marker == null
        ? (page.ledger_index_min ?? 0)
        : oldest === undefined
          ? Number.POSITIVE_INFINITY
          : oldest + 1,
  };
};
