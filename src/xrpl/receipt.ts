import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import { escrowMove } from './escrow.ts';
import { accountTxEntry, dateOf, paymentFlow } from './ledger.ts';
import { toRlusdFlows } from './rlusd.ts';

const txResult = v.looseObject({
  Account: v.string(),
  close_time_iso: v.optional(v.string()),
  date: v.optional(v.number()),
  Destination: v.optional(v.string()),
  ledger_index: v.optional(v.number()),
  meta: v.optional(v.unknown()),
  TransactionType: v.string(),
  validated: v.optional(v.boolean()),
});

const settled = v.object({ meta: v.object({ TransactionResult: v.string() }) });

/** One transaction for the /tx receipt page, read from the ledger in the browser. */
// `tx` answers in API v1 shape: the transaction fields sit at the top level next to `meta`.
export const readReceipt = async (client: RpcClient, hash: string, issuer: string | null) => {
  const tx = v.parse(txResult, await client.request('tx', { transaction: hash }));
  const entry = v.parse(accountTxEntry, { hash, meta: tx.meta, tx, validated: tx.validated });
  const flow = paymentFlow(entry);

  const rlusd =
    tx.Destination && issuer ? toRlusdFlows(tx.Destination, [entry], issuer)[0] : undefined;

  const outcome = v.safeParse(settled, entry);
  const validated = tx.validated === true;

  return {
    // Every validated transaction has a close time, not only the payments `flow` and `rlusd` describe.
    closedAt: validated ? dateOf(tx.close_time_iso, tx.date) : null,
    escrow: escrowMove(tx.TransactionType, tx.meta),
    flow,
    rlusd,
    ledgerIndex: tx.ledger_index ?? null,
    result: outcome.success ? outcome.output.meta.TransactionResult : null,
    tx,
    validated,
  };
};

export type Receipt = Awaited<ReturnType<typeof readReceipt>>;

/**
 * The accounts a receipt may belong to as a donation box: the submitter and destination of a payment, and for an
 * escrow also its owner and who received the money (a finish or cancel names no Destination itself).
 */
export const receiptParties = ({ escrow, tx }: Pick<Receipt, 'escrow' | 'tx'>) => [
  ...new Set(
    [tx.Account, tx.Destination, escrow?.owner, escrow?.to].filter(
      (address) => address !== undefined,
    ),
  ),
];
