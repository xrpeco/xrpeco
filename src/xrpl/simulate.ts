import * as v from 'valibot';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import { encode, type TxJson } from 'xrp-dev/codec';
import type { JsonRecord } from 'xrp-dev/x402';
import { jsonValue } from '../agent/schema.ts';
import { isMissing } from './account.ts';
import { classicAddress } from './schemas.ts';

export const unsignedTxSchema = v.objectWithRest(
  {
    Account: v.pipe(classicAddress, v.description('Sender XRPL classic address')),
    Fee: v.optional(v.string()),
    TransactionType: v.pipe(
      v.string(),
      v.description('XRPL TransactionType (e.g. Payment, EscrowFinish)'),
      v.minLength(2),
      v.maxLength(40),
    ),
  },
  jsonValue,
);

type UnsignedTxInput = v.InferOutput<typeof unsignedTxSchema>;

/**
 * `applied` and `validated` are always false: simulate never applies or validates anything
 * (xrpl.org simulate method). `wouldSucceed` is the dry-run verdict on the current open ledger,
 * which can differ from the real result once ledger state changes.
 */
type SimulationResult = {
  applied: false;
  engineResult: string;
  engineResultMessage: string;
  feeDrops: string | null;
  humanSummary: string;
  mode: 'xrpl-simulate-rpc' | 'preflight-fallback';
  validated: false;
  wouldSucceed: boolean;
};

const simulateRpcResponse = v.object({
  engine_result: v.optional(v.string()),
  engine_result_message: v.optional(v.string()),
  meta: v.optional(
    v.object({
      TransactionResult: v.optional(v.string()),
    }),
  ),
  tx_json: v.optional(
    v.object({
      Fee: v.optional(v.string()),
    }),
  ),
});

const accountInfoMini = v.object({
  account_data: v.object({
    Balance: v.string(),
    Sequence: v.number(),
  }),
});

/** Not a ledger code: the node could not be asked, so nothing is known about the outcome. */
const UNCHECKED = 'unchecked';

const unchecked = (
  reason: string,
  feeDrops: string | null,
  mode: SimulationResult['mode'],
): SimulationResult => ({
  applied: false,
  engineResult: UNCHECKED,
  engineResultMessage: reason,
  feeDrops,
  humanSummary: `Could not check this transaction with the ledger (${reason}). Try again before signing.`,
  mode,
  validated: false,
  wouldSucceed: false,
});

const summarizeResult = (code: string, message: string, txType: string): string => {
  if (code === 'tesSUCCESS') {
    return `${txType} is expected to succeed on the ledger (nothing was signed or sent).`;
  }

  if (code === 'tecUNFUNDED_PAYMENT' || code === 'tecINSUFF_FEE') {
    return `${txType} is expected to fail for lack of funds (${code}).`;
  }

  if (code === 'terNO_ACCOUNT' || code === 'actNotFound') {
    return 'The sending or receiving account is not activated yet.';
  }

  return `${txType} preflight result: ${code}${message ? ` (${message})` : ''}`;
};

/**
 * Dry-runs an unsigned XRPL transaction via the native `simulate` RPC method (zero ledger state mutation).
 * Falls back to binary codec + account_info preflight checks if the connected node does not support `simulate`.
 */
export const simulateTransaction = async (
  client: RpcClient,
  tx: UnsignedTxInput,
): Promise<SimulationResult> => {
  const txType = tx.TransactionType;
  const account = tx.Account;
  const fallbackFeeDrops = tx.Fee ?? '12';

  const unsigned: JsonRecord = { ...tx };
  delete unsigned.SigningPubKey;
  delete unsigned.TxnSignature;

  try {
    const raw = await client.request('simulate', { tx_json: unsigned });
    const parsed = v.safeParse(simulateRpcResponse, raw);

    if (parsed.success) {
      const code =
        parsed.output.engine_result ?? parsed.output.meta?.TransactionResult ?? 'UNKNOWN';

      const message = parsed.output.engine_result_message ?? '';
      const feeDrops = parsed.output.tx_json?.Fee ?? fallbackFeeDrops;

      return {
        applied: false,
        engineResult: code,
        engineResultMessage: message,
        feeDrops,
        humanSummary: summarizeResult(code, message, txType),
        mode: 'xrpl-simulate-rpc',
        validated: false,
        wouldSucceed: code === 'tesSUCCESS',
      };
    }
  } catch (error) {
    // xrpl.org simulate: `notImpl` means this transaction type is not supported (e.g. Batch), so no node can dry-run it.
    if (error instanceof ClientError && /notImpl/i.test(error.message)) {
      return {
        ...unchecked(`simulate does not support ${txType}`, tx.Fee ?? null, 'xrpl-simulate-rpc'),
        humanSummary: `The simulate method does not support ${txType}, so its ledger outcome cannot be checked in advance.`,
      };
    }

    // Only fall back when the RPC node does not implement `simulate` at all.
    if (error instanceof ClientError && !/unknownCmd|Unknown method/i.test(error.message)) {
      return unchecked(error.message, tx.Fee ?? null, 'xrpl-simulate-rpc');
    }
  }

  // Preflight fallback: validate canonical XRPL binary encoding + sender account existence.
  try {
    // SAFETY: `tx` is validated by `unsignedTxSchema` (`Account`, `TransactionType`, and JSON values) and `encode` validates every XRPL binary field.
    encode({
      Fee: '12',
      Sequence: 1,
      ...unsigned,
    } as TxJson);
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);

    return {
      applied: false,
      engineResult: 'temMALFORMED',
      engineResultMessage: msg,
      feeDrops: null,
      humanSummary: `Malformed transaction (binary encoding failed): ${msg}`,
      mode: 'preflight-fallback',
      validated: false,
      wouldSucceed: false,
    };
  }

  try {
    const info = await client.request('account_info', {
      account,
      ledger_index: 'validated',
    });

    const parsedInfo = v.safeParse(accountInfoMini, info);

    if (parsedInfo.success) {
      return {
        // Format and account checks say nothing about what the ledger would decide, so no engine code is claimed.
        applied: false,
        engineResult: UNCHECKED,
        engineResultMessage: `Preflight passed (balance ${parsedInfo.output.account_data.Balance} drops, next seq ${parsedInfo.output.account_data.Sequence}); this node cannot dry-run it.`,
        feeDrops: fallbackFeeDrops,
        humanSummary: `${txType} passed format checks and the sending account exists, but this node cannot dry-run it, so the ledger outcome is unknown.`,
        mode: 'preflight-fallback',
        validated: false,
        wouldSucceed: false,
      };
    }
  } catch (error) {
    if (error instanceof ClientError && isMissing(error)) {
      return {
        applied: false,
        engineResult: 'terNO_ACCOUNT',
        engineResultMessage: 'Account not found on ledger.',
        feeDrops: fallbackFeeDrops,
        humanSummary: 'The sending account is not activated on the XRPL yet.',
        mode: 'preflight-fallback',
        validated: false,
        wouldSucceed: false,
      };
    }

    // A node's error text is safe to show; anything else is our own bug and its message stays in the logs.
    if (!(error instanceof ClientError)) {
      // eslint-disable-next-line no-console
      console.error('simulate: account_info failed', error);
    }

    return unchecked(
      error instanceof ClientError ? error.message : 'the ledger node could not be read',
      fallbackFeeDrops,
      'preflight-fallback',
    );
  }

  return unchecked(
    'the account_info reply could not be read',
    fallbackFeeDrops,
    'preflight-fallback',
  );
};
