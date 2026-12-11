import * as v from 'valibot';
import { isValidClassicAddress } from 'xrp-dev/address';
import type { TxJson } from 'xrp-dev/codec';
import { notifyStored, storedAtom } from '../lib/storage.ts';
import { escrowCreateTx } from '../xrpl/escrow.ts';
import { rippleTime } from '../xrpl/rippleTime.ts';
import { PROXY_NAME_MAX } from './anpi.ts';

/**
 * A paper voucher for someone without a phone: the supporter escrows XRP to one shop under a crypto-condition and
 * prints the fulfillment as a QR. Only that shop can receive it, only with the paper, and after `days` the supporter
 * can take it back with EscrowCancel (the wallet page's escrow list).
 */
const VOUCHER_TAG = 'xrp.eco/proxy-pay/v1';
export const VOUCHER_DAYS = [7, 30, 90] as const;
const DAY_SECONDS = 86_400;

const address = v.pipe(v.string(), v.check(isValidClassicAddress));

const voucherCode = v.object({
  f: v.pipe(v.string(), v.regex(/^A0228020[\dA-F]{64}$/)),
  n: v.pipe(v.string(), v.maxLength(PROXY_NAME_MAX)),
  o: address,
  t: v.literal(VOUCHER_TAG),
});

type VoucherCode = v.InferOutput<typeof voucherCode>;

export const encodeVoucher = (fields: Omit<VoucherCode, 't'>) =>
  JSON.stringify({ ...fields, t: VOUCHER_TAG });

export const parseVoucher = (text: string): VoucherCode | null => {
  try {
    const parsed = v.safeParse(voucherCode, JSON.parse(text));

    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
};

const finishTx = v.object({
  Fulfillment: v.string(),
  hash: v.optional(v.string()),
  Owner: v.string(),
  TransactionType: v.literal('EscrowFinish'),
});

// API v2 nests the transaction in `tx_json` with the hash beside it; v1 puts both in `tx`.
const finishedVoucher = v.object({
  hash: v.optional(v.string()),
  meta: v.object({
    AffectedNodes: v.array(v.looseObject({})),
    TransactionResult: v.literal('tesSUCCESS'),
  }),
  tx: v.optional(finishTx),
  tx_json: v.optional(finishTx),
  validated: v.literal(true),
});

const deletedEscrow = v.object({
  DeletedNode: v.object({
    FinalFields: v.object({ Destination: v.string() }),
    LedgerEntryType: v.literal('Escrow'),
  }),
});

/**
 * The hash of the EscrowFinish that already paid this voucher to `shop`, from an account_tx history that holds it
 * (the owner's or the shop's), or null.
 * The fulfillment is printed in plain text, so anyone who saw the paper may have finished it before the holder came.
 */
export const voucherPaidTo = (
  transactions: ReadonlyArray<unknown>,
  code: Pick<VoucherCode, 'f' | 'o'>,
  shop: string,
): string | null => {
  for (const entry of transactions) {
    const parsed = v.safeParse(finishedVoucher, entry);
    const tx = parsed.success ? (parsed.output.tx_json ?? parsed.output.tx) : undefined;

    if (!parsed.success || !tx || tx.Owner !== code.o || tx.Fulfillment.toUpperCase() !== code.f) {
      continue;
    }

    const paidShop = parsed.output.meta.AffectedNodes.some((node) => {
      const escrow = v.safeParse(deletedEscrow, node);

      return escrow.success && escrow.output.DeletedNode.FinalFields.Destination === shop;
    });

    if (paidShop) {
      return parsed.output.hash ?? tx.hash ?? null;
    }
  }

  return null;
};

export const voucherCreateTx = (input: {
  account: string;
  condition: string;
  days: number;
  destination: string;
  destinationTag?: number;
  drops: bigint;
  now: Date;
}): TxJson => {
  const tx: TxJson = {
    ...escrowCreateTx(input),
    CancelAfter: rippleTime(input.now) + input.days * DAY_SECONDS,
  };

  if (input.destinationTag !== undefined) {
    tx.DestinationTag = input.destinationTag;
  }

  return tx;
};

const SAVED_KEY = 'eco:proxy-vouchers';

const savedVoucher = v.object({
  code: v.string(),
  createdAt: v.number(),
  drops: v.string(),
  // Unix ms when the escrow CancelAfter passes; optional for vouchers saved before it was stored.
  /** Unix ms */
  expiresAt: v.optional(v.number()),
  shop: v.string(),
});

export type SavedVoucher = v.InferOutput<typeof savedVoucher>;

// The fulfillment exists only here and on paper: losing both locks the XRP until CancelAfter.
const readSavedVouchers = (): Array<SavedVoucher> => {
  try {
    return v.parse(v.array(savedVoucher), JSON.parse(localStorage.getItem(SAVED_KEY) ?? '[]'));
  } catch {
    return [];
  }
};

// A voucher's escrow cancels after at most the longest validity, and the fulfillment is worthless from then on: the
// device keeps a week more, then drops it so the list does not grow for ever.
const KEEP_MS = (Math.max(...VOUCHER_DAYS) + 7) * DAY_SECONDS * 1000;

export const saveVoucher = (voucher: SavedVoucher) => {
  const kept = readSavedVouchers().filter((saved) => voucher.createdAt - saved.createdAt < KEEP_MS);

  localStorage.setItem(SAVED_KEY, JSON.stringify([voucher, ...kept]));
  notifyStored(SAVED_KEY);
};

export const removeVoucher = (code: string) => {
  const kept = readSavedVouchers().filter((saved) => saved.code !== code);

  localStorage.setItem(SAVED_KEY, JSON.stringify(kept));
  notifyStored(SAVED_KEY);
};

export const savedVouchersAtom = storedAtom<Array<SavedVoucher>>(
  SAVED_KEY,
  v.array(savedVoucher),
  [],
);
