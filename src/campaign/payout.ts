import * as v from 'valibot';
import type { Flow } from '../xrpl/ledger.ts';
import { memoText } from '../xrpl/meaning.ts';
import { formatXrp } from '../xrpl/network.ts';
import { formatMicro, type RlusdFlow } from '../xrpl/rlusd.ts';

// Only the fields the rule reads. Missing ones (a non-Payment has no Destination) stay undefined, and that is a
// definite "not a payout" rather than a parse error.
export const ledgerTx = v.object({
  Account: v.optional(v.string()),
  Destination: v.optional(v.string()),
  Memos: v.optional(
    v.array(
      v.object({
        Memo: v.object({ MemoData: v.optional(v.string()), MemoType: v.optional(v.string()) }),
      }),
    ),
  ),
  TransactionType: v.optional(v.string()),
  meta: v.optional(v.object({ TransactionResult: v.optional(v.string()) })),
  validated: v.optional(v.boolean()),
});

type PayoutVerdict = 'payout' | 'not-payout' | 'pending';

// 'pending' is kept apart from 'not-payout': an unvalidated answer may still become a payout, so the caller must
// ask the donor to retry instead of rejecting the hash.
export const classifyPayout = (tx: v.InferOutput<typeof ledgerTx>, box: string): PayoutVerdict => {
  if (tx.validated !== true) {
    return 'pending';
  }

  const isBoxPayment =
    tx.TransactionType === 'Payment' &&
    tx.Account === box &&
    tx.Destination !== undefined &&
    tx.Destination !== box;

  // A transfer the box makes into a voucher program (voucher-fund memo) moves its money but spends nothing for
  // the public; counting it would let a spending report or a crane pass on it.
  const isVoucherFunding = memoText(tx, 'voucher-fund') !== null;

  return isBoxPayment && !isVoucherFunding && tx.meta?.TransactionResult === 'tesSUCCESS'
    ? 'payout'
    : 'not-payout';
};

/** One payment out of the box, in its own currency: XRP and RLUSD are never added together. */
export type SpendingPayout = {
  amount: string;
  closedAt: number | null;
  counterparty: string;
  currency: 'RLUSD' | 'XRP';
  hash: string;
};

export const spendingPayouts = (
  flows: ReadonlyArray<Flow>,
  rlusd: ReadonlyArray<RlusdFlow>,
): Array<SpendingPayout> =>
  [
    ...flows.flatMap(({ closedAt, counterparty, direction, drops, hash }) =>
      direction === 'out'
        ? [{ amount: formatXrp(drops), closedAt, counterparty, currency: 'XRP' as const, hash }]
        : [],
    ),
    ...rlusd.flatMap(({ closedAt, counterparty, direction, hash, micro }) =>
      direction === 'out'
        ? [{ amount: formatMicro(micro), closedAt, counterparty, currency: 'RLUSD' as const, hash }]
        : [],
    ),
  ].sort((a, b) => (b.closedAt ?? 0) - (a.closedAt ?? 0));

// One report cites at most UPDATE_TX_MAX payouts, so a longer list only scrolls. Uncited ones come first: each report
// moves the next unexplained payouts into the list, however old they are.
const CITE_CHOICES = 20;

export const citeChoices = (payouts: ReadonlyArray<SpendingPayout>, cited: ReadonlySet<string>) =>
  [
    ...payouts.filter((payout) => !cited.has(payout.hash)),
    ...payouts.filter((payout) => cited.has(payout.hash)),
  ].slice(0, CITE_CHOICES);

/** The heading of /tx: only a validated, successful payment into a box is a donation receipt. */
export const receiptKind = ({
  box,
  result,
  tx,
  validated,
}: {
  box: string | null;
  result: string | null;
  tx: { Account: string; Destination?: string; TransactionType: string };
  validated: boolean;
}) => {
  if (!box || !validated || result !== 'tesSUCCESS' || tx.TransactionType !== 'Payment') {
    return 'other';
  }

  if (tx.Destination === box) {
    return 'gift';
  }

  return tx.Account === box ? 'payout' : 'other';
};
