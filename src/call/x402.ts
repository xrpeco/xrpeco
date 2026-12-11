import * as v from 'valibot';
import { submitAndWait, type RpcClient } from 'xrp-dev/client';
import { decode, signerMatchesAccount, verifyTransaction } from 'xrp-dev/codec';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import type { Facilitator, PaymentRequirements } from 'xrp-dev/x402';
import { utf8 } from '../xrpl/hex.ts';
import { PARTIAL_PAYMENT } from '../xrpl/offline.ts';

// CAIP-2 id of the XRPL testnet; the paid feed exists only there.
export const X402_TESTNET = 'xrpl:1';

// The payment carries this in its InvoiceID field, so one signed payment can pay for one invoice only.
export const invoiceHash = (invoiceId: string) => bytesToHex(sha256(utf8(invoiceId)));

const signature = v.object({
  payload: v.object({
    invoiceId: v.pipe(v.string(), v.maxLength(200)),
    signedTxBlob: v.pipe(v.string(), v.regex(/^[\dA-F]+$/i), v.maxLength(4000)),
  }),
});

const txBounds = v.object({
  Fee: v.pipe(v.string(), v.regex(/^\d+$/)),
  LastLedgerSequence: v.pipe(v.number(), v.integer(), v.minValue(1)),
});

type PaymentCheck = { blob: string; ok: true; payer: string } | { ok: false; reason: string };

export const checkX402Payment = (
  paymentHeader: string,
  requirements: PaymentRequirements,
): PaymentCheck => {
  let blob: string;
  let invoiceId: string;
  let tx: ReturnType<typeof decode>;

  try {
    const header = v.parse(
      signature,
      JSON.parse(
        new TextDecoder().decode(Uint8Array.from(atob(paymentHeader), (ch) => ch.charCodeAt(0))),
      ),
    );

    blob = header.payload.signedTxBlob;
    invoiceId = header.payload.invoiceId;
    tx = decode(blob);
  } catch {
    return { ok: false, reason: 'unreadable' };
  }

  if (!verifyTransaction(blob) || !signerMatchesAccount(blob)) {
    return { ok: false, reason: 'bad_signature' };
  }

  if (
    tx.TransactionType !== 'Payment' ||
    tx.Destination !== requirements.payTo ||
    tx.Delegate !== undefined ||
    tx.AccountTxnID !== undefined
  ) {
    return { ok: false, reason: 'wrong_destination' };
  }

  // Require a bounded LastLedgerSequence and valid Fee so submitAndWait cannot stall indefinitely.
  const bounds = v.safeParse(txBounds, tx);

  if (!bounds.success || BigInt(bounds.output.Fee) < 10n) {
    return { ok: false, reason: 'invalid_tx_bounds' };
  }

  // Exact XRP only: a partial payment or a path could deliver less than the Amount it names.
  if (
    tx.Amount !== requirements.amount ||
    requirements.asset !== 'XRP' ||
    tx.SendMax !== undefined ||
    tx.DeliverMin !== undefined ||
    tx.Paths !== undefined ||
    (Number(tx.Flags ?? 0) & PARTIAL_PAYMENT) !== 0
  ) {
    return { ok: false, reason: 'wrong_amount' };
  }

  if (invoiceId !== requirements.extra?.invoiceId || tx.InvoiceID !== invoiceHash(invoiceId)) {
    return { ok: false, reason: 'wrong_invoice' };
  }

  return { blob, ok: true, payer: String(tx.Account) };
};

// In-process facilitator: verify offline, settle by submitting the payer's own signed blob. It holds no key.
export const ledgerFacilitator = (client: RpcClient, network: string): Facilitator => ({
  settle: async ({ paymentHeader, paymentRequirements }) => {
    const check = checkX402Payment(paymentHeader, paymentRequirements);

    if (!check.ok) {
      return { errorReason: check.reason, success: false };
    }

    try {
      const result = await submitAndWait(client, check.blob);

      return result.transaction_result === 'tesSUCCESS'
        ? { network, payer: check.payer, success: true, transaction: result.hash }
        : { errorReason: result.transaction_result, success: false };
    } catch (error) {
      return {
        errorReason: error instanceof Error ? error.message : String(error),
        success: false,
      };
    }
  },
  verify: async ({ paymentHeader, paymentRequirements }) => {
    const check = checkX402Payment(paymentHeader, paymentRequirements);

    return check.ok
      ? { isValid: true, payer: check.payer }
      : { invalidReason: check.reason, isValid: false };
  },
});
