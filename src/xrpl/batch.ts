import { ClientError, autofill, submitAndWait, type RpcClient } from 'xrp-dev/client';
import { encode, hashTransaction, type TxJson } from 'xrp-dev/codec';
import { inChunks } from '../lib/d1.ts';
import { finishFeeUnits } from './escrow.ts';
import { awaitLedger, isTxNotFound } from './failover.ts';
import { XRPECO_SOURCE_TAG } from './meaning.ts';
import { announceSent } from './sent.ts';

/**
 * `submitAndWait` whose timeout names the transaction (`[tx <hash>]`, read by `formatFriendlyError`): the person must
 * look up that one transaction before sending again, because an earlier payment can match its amount and receiver.
 */
export const submitAndWaitNamed = (client: RpcClient, blob: string) =>
  submitAndWait(client, blob).catch((error: unknown) => {
    throw error instanceof ClientError && error.reason === 'timeout'
      ? new Error(`${error.message} [tx ${hashTransaction(blob)}]`, { cause: error })
      : error;
  });

export const BATCH_MODE = {
  ALL_OR_NOTHING: 0x00_01_00_00,
  INDEPENDENT: 0x00_08_00_00,
  ONLY_ONE: 0x00_02_00_00,
  UNTIL_FAILURE: 0x00_04_00_00,
} as const;

export type BatchMode = keyof typeof BATCH_MODE;

// XLS-56 caps one Batch at 8 inner transactions; INNER_BATCH_TXN is the tfInnerBatchTxn flag of an inner.
export const BATCH_MAX = 8;

export const INNER_BATCH_TXN = 0x40_00_00_00;

/**
 * Sends `txs` in INDEPENDENT Batches of up to BATCH_MAX. An inner that fails never holds back the rest, so the caller
 * must look at `results` (one per tx, in order; null = skipped): a Batch that is processed says nothing about its
 * inners. If a later Batch throws, the earlier results are still returned next to the error.
 */
export const sendInBatches = async (
  sendBatch: (txs: ReadonlyArray<TxJson>, mode: 'INDEPENDENT') => Promise<Array<InnerResult>>,
  txs: ReadonlyArray<TxJson>,
): Promise<{ error: unknown; results: Array<InnerResult> }> => {
  const results: Array<InnerResult> = [];

  try {
    for (const chunk of inChunks(txs, BATCH_MAX)) {
      // One passkey confirmation per Batch, so the batches go one after another.
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      results.push(...(await sendBatch(chunk, 'INDEPENDENT')));
    }
  } catch (error) {
    return { error, results };
  }

  return { error: null, results };
};

/** Not an engine code: the outer Batch was processed, but this inner's outcome could not be read. */
export const UNKNOWN_RESULT = 'unknown';

/**
 * Whether the inner at `index` may have landed, so it must not be sent again: applied, or its outcome unknown. A tx the
 * throwing Batch never reached has no result: it did not land.
 */
export const mayHaveLanded = (results: ReadonlyArray<InnerResult>, index: number) =>
  results[index]?.result === 'tesSUCCESS' || results[index]?.result === UNKNOWN_RESULT;

// The base fees an inner transaction would pay on its own.
const feeUnits = (tx: TxJson) =>
  tx.TransactionType === 'EscrowFinish' && tx.Fulfillment
    ? finishFeeUnits(String(tx.Fulfillment))
    : 1;

/**
 * A Batch whose inner transactions all come from `account`: the outer takes Sequence n, the inners n+1…, and the
 * outer Fee is 2 base fees plus what every inner would cost alone (the inners themselves carry Fee 0).
 */
export const buildBatch = ({
  account,
  baseFee,
  inner,
  lastLedgerSequence,
  mode,
  sequence,
}: {
  account: string;
  baseFee: bigint;
  inner: ReadonlyArray<TxJson>;
  lastLedgerSequence: number;
  mode: BatchMode;
  sequence: number;
}) => {
  if (inner.length < 2 || inner.length > BATCH_MAX) {
    throw new Error(`A batch holds between 2 and ${BATCH_MAX} transactions.`);
  }

  const raw = inner.map((tx, index) => ({
    ...tx,
    Account: account,
    Fee: '0',
    Flags: (Number(tx.Flags ?? 0) | INNER_BATCH_TXN) >>> 0,
    Sequence: sequence + 1 + index,
    SigningPubKey: '',
    SourceTag: XRPECO_SOURCE_TAG,
  }));

  const units = raw.reduce((sum, tx) => sum + feeUnits(tx), 2);

  return {
    hashes: raw.map((tx) => hashTransaction(encode(tx))),
    tx: {
      Account: account,
      Fee: String(baseFee * BigInt(units)),
      Flags: BATCH_MODE[mode],
      LastLedgerSequence: lastLedgerSequence,
      RawTransactions: raw.map((RawTransaction) => ({ RawTransaction })),
      Sequence: sequence,
      SourceTag: XRPECO_SOURCE_TAG,
      TransactionType: 'Batch',
    } satisfies TxJson,
  };
};

/** `result`: the engine code, null when the ledger skipped it, or 'unknown' when no node would say. */
export type InnerResult = { hash: string; result: string | null };

const LOOKUP_TRIES = 3;

// An inner transaction that was not applied never reaches the ledger, so "not found" means skipped (null). Any other
// failure is retried, then reported as unknown: throwing would hide the inners that did land, and a donor shown
// "failed" for a gift that landed gives it again.
const innerResult = async (client: RpcClient, hash: string): Promise<string | null> => {
  for (let attempt = 1; attempt <= LOOKUP_TRIES; attempt++) {
    try {
      const found = await client.request<{ meta?: { TransactionResult?: string } }>('tx', {
        transaction: hash,
      });

      return found.meta?.TransactionResult ?? null;
    } catch (error) {
      if (isTxNotFound(error)) {
        return null;
      }
    }
  }

  return UNKNOWN_RESULT;
};

/**
 * Signs the Batch once and submits it. The outer tesSUCCESS only means the batch was processed, so every inner is
 * looked up by hash; the caller decides what a skipped (null) or failed inner means.
 */
export const submitBatch = async (
  client: RpcClient,
  {
    account,
    inner,
    mode,
    sign,
  }: {
    account: string;
    inner: ReadonlyArray<TxJson>;
    mode: BatchMode;
    sign: (txs: ReadonlyArray<TxJson>) => Promise<Array<string>>;
  },
): Promise<Array<InnerResult>> => {
  // Autofill an empty Batch for Sequence, LastLedgerSequence and the load-scaled base fee of one transaction.
  const probe = await autofill(client, { Account: account, TransactionType: 'Batch' });

  const { hashes, tx } = buildBatch({
    account,
    baseFee: BigInt(String(probe.Fee)),
    inner,
    lastLedgerSequence: Number(probe.LastLedgerSequence),
    mode,
    sequence: Number(probe.Sequence),
  });

  const [blob] = await sign([tx]);

  if (!blob) {
    throw new Error('Signing returned no batch transaction.');
  }

  return submitSignedBatch(client, blob, hashes);
};

/** Submits a fully signed Batch and reads each inner's result by its hash, in order. */
export const submitSignedBatch = async (
  client: RpcClient,
  blob: string,
  hashes: ReadonlyArray<string>,
): Promise<Array<InnerResult>> => {
  const outer = await submitAndWaitNamed(client, blob);

  await awaitLedger(client, outer.tx.ledger_index);
  // Validated, success or not: a refused Batch still charged its fee.
  announceSent();

  if (outer.transaction_result !== 'tesSUCCESS') {
    throw new Error(outer.transaction_result);
  }

  return Promise.all(
    hashes.map(async (hash) => ({ hash, result: await innerResult(client, hash) })),
  );
};
