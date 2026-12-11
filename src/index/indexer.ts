import * as v from 'valibot';
import { asc, db, eq } from 'void/db';
import { env } from 'void/env';
import { ClientError, type NetworkKey, type RpcClient } from 'xrp-dev/client';
import { campaign, campaignLedger, ledgerFlow, rlusdFlow } from '../../db/schema.ts';
import { live } from '../fate/server.ts';
import { asBatch, D1_MAX_PARAMS, inChunks } from '../lib/d1.ts';
import { mapLimit } from '../lib/mapLimit.ts';
import { type AccountState, readAccount } from '../xrpl/account.ts';
import { accountTxPage } from '../xrpl/ledger.ts';
import { rlusdIssuer } from '../xrpl/rlusd.ts';
import { historyClients } from '../xrpl/serverClient.ts';
import {
  flowRows,
  idleSaveDue,
  indexCursor,
  indexedAfter,
  readDue,
  rlusdRows,
  rowFlow,
  summarize,
  summarizeRlusd,
} from './flows.ts';

// ledger_index_min past the newest validated ledger: nothing new yet.
const isAhead = (error: ClientError) => /lgrIdxsInvalid/i.test(error.message);

// Bound parameters per ledger_flow row.
const FLOW_COLUMNS = 9;
const PAGE_SIZE = 200;

// The indexer's select: the campaign's own columns plus the ledger summary, which a left join leaves null for a box
// never read.
export type CampaignRow = Pick<typeof campaign.$inferSelect, 'account' | 'createdAt' | 'id'> & {
  [K in 'changedAt' | 'checkedAt' | 'indexedLedger' | 'lastTx']:
    | (typeof campaignLedger.$inferSelect)[K]
    | null;
};

// `rotating`: more boxes than one tick reads (see idleSaveDue).
export type Budget = { requests: number; rotating: boolean };

const saveSummary = async (
  box: CampaignRow,
  values: Partial<typeof campaignLedger.$inferInsert>,
) => {
  const row = { checkedAt: Date.now(), ...values };

  await db
    .insert(campaignLedger)
    .values({ ...row, id: box.id })
    .onConflictDoUpdate({ set: row, target: campaignLedger.id });
};

// Spends one request from the tick's shared budget; false once it is used up.
const takeBudget = (budget: Budget) => {
  if (budget.requests <= 0) {
    return false;
  }

  budget.requests--;

  return true;
};

const publish = (id: string) => {
  live.update('CampaignLedger', id, {
    changed: [
      'averageDrops',
      'balanceDrops',
      'donors',
      'gifts',
      'indexedLedger',
      'lastGiftAt',
      'medianDrops',
      'paidOutDrops',
      'receivedDrops',
      'rlusdGifts',
      'rlusdMicro',
    ],
  });
  live.connection('Campaign.flows', { id }).invalidate();
  live.connection('Campaign.rlusdFlows', { id }).invalidate();
  live.update('Campaign', id, { changed: ['ledger'] });
};

// Unfunded: nothing to read. The row still lets cards show 0 instead of "not read". An account indexed before and
// gone now went with a network reset, so its old flows and totals go too.
const saveMissing = async (box: CampaignRow, budget: Budget) => {
  if (!box.indexedLedger) {
    return idleSaveDue(box.checkedAt, Date.now(), budget.rotating)
      ? saveSummary(box, { balanceDrops: 0 })
      : undefined;
  }

  await db.batch([
    db.delete(ledgerFlow).where(eq(ledgerFlow.campaignId, box.id)),
    db.delete(rlusdFlow).where(eq(rlusdFlow.campaignId, box.id)),
  ]);
  await saveSummary(box, {
    balanceDrops: 0,
    indexedLedger: 0,
    lastTx: null,
    ...summarize(box.createdAt.getTime(), []),
    ...summarizeRlusd(box.createdAt.getTime(), []),
  });
  publish(box.id);
};

/** Reads what is new on one campaign account since the last run, within the shared request budget. */
const indexCampaign = async (
  clients: ReadonlyArray<RpcClient>,
  box: CampaignRow,
  budget: Budget,
  network: NetworkKey,
) => {
  if (!takeBudget(budget)) {
    return;
  }

  let info: Extract<AccountState, { status: 'active' }> | null = null;
  let stickyClient: RpcClient = clients[0];
  let lastError: unknown;

  for (const candidate of clients) {
    try {
      const state = await readAccount(candidate, box.account);

      if (state.status === 'missing') {
        return await saveMissing(box, budget);
      }

      info = state;
      stickyClient = candidate;
      break;
    } catch (error) {
      lastError = error;

      if (!takeBudget(budget)) {
        break;
      }
    }
  }

  if (!info) {
    throw lastError ?? new Error('No XRPL node answered account_info.');
  }

  const balanceDrops = Number(info.balance);
  const { lastTx } = info;
  const cursor = indexCursor(box.indexedLedger, info.ledgerIndex);

  if (cursor.reset) {
    await db.batch([
      db.delete(ledgerFlow).where(eq(ledgerFlow.campaignId, box.id)),
      db.delete(rlusdFlow).where(eq(rlusdFlow.campaignId, box.id)),
    ]);
  }

  let { indexed } = cursor;

  // Nothing touched the account since the last read, so every ledger up to this one is already indexed.
  if (indexed > 0 && lastTx === box.lastTx) {
    return idleSaveDue(box.checkedAt, Date.now(), budget.rotating)
      ? saveSummary(box, { balanceDrops, indexedLedger: Math.max(indexed, info.ledgerIndex) })
      : undefined;
  }

  // Keep pagination pinned to stickyClient and to the first request's range, so the marker always continues the
  // query it came from; `indexed` moves on as pages arrive.
  const { ledgerMin } = cursor;
  let marker: unknown;
  let done = false;
  let added = 0;

  while (!done && takeBudget(budget)) {
    let page: v.InferOutput<typeof accountTxPage>;

    try {
      page = v.parse(
        accountTxPage,
        await stickyClient.request('account_tx', {
          account: box.account,
          forward: true,
          ledger_index_max: -1,
          ledger_index_min: ledgerMin,
          limit: PAGE_SIZE,
          marker,
        }),
      );
    } catch (error) {
      if (!(error instanceof ClientError && isAhead(error))) {
        throw error;
      }

      done = true;
      break;
    }

    const rows = flowRows(box.id, box.account, page.transactions);
    const issuer = rlusdIssuer(network);
    const rlusd = issuer ? rlusdRows(box.id, box.account, issuer, page.transactions) : [];

    const inserts = asBatch([
      ...inChunks(rows, Math.floor(D1_MAX_PARAMS / FLOW_COLUMNS)).map((part) =>
        db.insert(ledgerFlow).values(part).onConflictDoNothing(),
      ),
      ...inChunks(rlusd, Math.floor(D1_MAX_PARAMS / FLOW_COLUMNS)).map((part) =>
        db.insert(rlusdFlow).values(part).onConflictDoNothing(),
      ),
    ]);

    if (inserts) {
      await db.batch(inserts);
    }

    added += rows.length + rlusd.length;
    ({ done, indexed } = indexedAfter(indexed, page));
    marker = page.marker;
  }

  const caughtUp = done && indexed >= info.ledgerIndex;

  if (added === 0 && box.indexedLedger && !cursor.reset) {
    // Not caught up: keep the old PreviousTxnID so the next run pages on from `indexed`.
    return saveSummary(box, {
      balanceDrops,
      indexedLedger: indexed,
      lastTx: caughtUp ? lastTx : box.lastTx,
    });
  }

  // ponytail: re-sums every row of the box on each change; keep running totals if boxes reach ~100k rows.
  const [flows, rlusdRowsOfBox] = await Promise.all([
    db
      .select({
        closedAt: ledgerFlow.closedAt,
        counterparty: ledgerFlow.counterparty,
        direction: ledgerFlow.direction,
        drops: ledgerFlow.drops,
        hash: ledgerFlow.hash,
        ledger: ledgerFlow.ledger,
      })
      .from(ledgerFlow)
      .where(eq(ledgerFlow.campaignId, box.id)),
    db
      .select({
        closedAt: rlusdFlow.closedAt,
        direction: rlusdFlow.direction,
        micro: rlusdFlow.micro,
      })
      .from(rlusdFlow)
      .where(eq(rlusdFlow.campaignId, box.id)),
  ]);

  await saveSummary(box, {
    changedAt: Date.now(),
    balanceDrops,
    indexedLedger: indexed,
    // Kept only once caught up: a stale value makes the next run page on from `indexed`.
    lastTx: caughtUp ? lastTx : null,
    ...summarize(
      box.createdAt.getTime(),
      flows.map((row) => rowFlow({ ...row, message: null })),
    ),
    ...summarizeRlusd(box.createdAt.getTime(), rlusdRowsOfBox),
  });

  publish(box.id);
};

// Under Workers' 50-subrequest cap on the free plan. Idle boxes cost one request each, so ~40 boxes a tick;
// the least recently checked go first, so more boxes than that are covered in turn.
const TICK_REQUESTS = 40;

// A few boxes at once keeps a tick well under a minute without bursting the public nodes.
const CONCURRENCY = 4;

/** One cron tick (crons/ledger.ts): every campaign, oldest check first, within the request budget. */
export const indexAll = async (network: NetworkKey = env.XRPL_NETWORK) => {
  const now = Date.now();

  const boxes = (
    await db
      .select({
        account: campaign.account,
        changedAt: campaignLedger.changedAt,
        checkedAt: campaignLedger.checkedAt,
        createdAt: campaign.createdAt,
        id: campaign.id,
        indexedLedger: campaignLedger.indexedLedger,
        lastTx: campaignLedger.lastTx,
      })
      .from(campaign)
      .leftJoin(campaignLedger, eq(campaignLedger.id, campaign.id))
      // SQLite sorts NULL first: boxes never read go before all others.
      .orderBy(asc(campaignLedger.checkedAt))
  ).filter((box) => readDue(box, now));

  const clients = historyClients(network);
  const budget: Budget = { requests: TICK_REQUESTS, rotating: boxes.length > TICK_REQUESTS };

  await mapLimit(boxes, CONCURRENCY, async (box) => {
    if (budget.requests <= 0) {
      return;
    }

    try {
      await indexCampaign(clients, box, budget, network);
    } catch (error) {
      // One box's bad answer must not stop the others; it stays first in line for the next tick.
      // eslint-disable-next-line no-console
      console.error(`ledger index ${box.id}:`, error);
    }
  });
};
