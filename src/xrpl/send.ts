import { Data, Predicate } from 'effect';
import { useMemo } from 'react';
import * as v from 'valibot';
import { fetch as fetchRoute } from 'void/client';
import { autofill, submit, type RpcClient, type SubmitAndWaitResult } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { type BatchMode, type InnerResult, submitAndWaitNamed, submitBatch } from './batch.ts';
import { confirmSend } from './confirm.ts';
import { preflight } from './destination.ts';
import { finishFee, finishFeeUnits, RLUSD_CURRENCY } from './escrow.ts';
import { awaitLedger } from './failover.ts';
import { withMeaning } from './meaning.ts';
import { formatXrp, isMainnet, shortAddress, useClient, useNetwork } from './network.ts';
import { classicAddress, dropsString } from './schemas.ts';
import { announceSent } from './sent.ts';
import { noWalletText, withWallet } from './wallet.ts';
import { readWallet } from './walletStore.ts';

// One passkey ceremony signs at most this many; not a Batch transaction (that is BATCH_MAX in batch.ts).
const MAX_SIGNED_TOGETHER = 20;

const tokenAmount = v.object({
  currency: v.optional(v.string()),
  issuer: v.optional(v.string()),
  mpt_issuance_id: v.optional(v.string()),
  value: v.string(),
});

const amountText = (tx: TxJson) => {
  const drops = v.safeParse(dropsString, tx.Amount);

  if (drops.success) {
    return `${formatXrp(BigInt(drops.output))} XRP`;
  }

  const token = v.safeParse(tokenAmount, tx.Amount);

  if (!token.success) {
    return null;
  }

  const { currency, issuer, mpt_issuance_id: mpt, value } = token.output;

  // RLUSD's 40-hex currency code reads as noise; name it, and show who issues it (anyone can issue a token named RLUSD).
  if (currency === RLUSD_CURRENCY) {
    return `${value} RLUSD${issuer ? ` (${shortAddress(issuer)})` : ''}`;
  }

  return `${value} ${currency ?? `MPT ${mpt}`}`;
};

const describeTx = (tx: TxJson) =>
  [tx.TransactionType, tx.Destination ? `→ ${tx.Destination}` : null, amountText(tx)]
    .filter(Boolean)
    .join(' ');

/** The person declined the mainnet confirmation; nothing was signed. */
export class SendCancelled extends Data.TaggedError('SendCancelled')<{
  readonly message: string;
}> {}

/**
 * A transaction reached the ledger and got a result other than tesSUCCESS. `message` is that engine code (the first
 * failure), so the shared wording (src/lib/formatError.ts) reads it as before; `results` is every transaction sent,
 * in order, with its hash.
 */
export class LedgerRefused extends Data.TaggedError('LedgerRefused')<{
  readonly message: string;
  readonly results: ReadonlyArray<SubmitAndWaitResult>;
}> {}

export const isLedgerRefused = (error: unknown): error is LedgerRefused =>
  Predicate.isTagged(error, 'LedgerRefused');

const askMainnet = async (txs: ReadonlyArray<TxJson>) => {
  if (!(await confirmSend(txs.map(describeTx)))) {
    throw new SendCancelled({ message: 'Cancelled.' });
  }
};

export type SignAll = (txs: ReadonlyArray<TxJson>) => Promise<Array<string>>;

// One passkey ceremony signs the whole batch.
const signWithWallet: SignAll = (txs) =>
  withWallet((wallet) => txs.map((tx) => wallet.sign(tx).tx_blob));

const feeAnswer = v.object({ drops: v.object({ open_ledger_fee: dropsString }) });

// `finishFee` guesses 15 drops a base fee because an offline signature cannot ask; online the ledger's own open fee is
// read and the larger kept, as Batch counts its inner finishes.
const priceFinish = async (client: RpcClient, tx: TxJson): Promise<TxJson> => {
  if (tx.TransactionType !== 'EscrowFinish' || typeof tx.Fulfillment !== 'string') {
    return tx;
  }

  const { drops } = v.parse(feeAnswer, await client.request('fee'));
  const live = BigInt(finishFeeUnits(tx.Fulfillment)) * BigInt(drops.open_ledger_fee);
  const fixed = BigInt(finishFee(tx.Fulfillment));

  return { ...tx, Fee: String(live > fixed ? live : fixed) };
};

/**
 * The transaction was not included in a ledger: `tefPAST_SEQ` (another sender already used this Sequence) or a
 * `telCAN_NOT_QUEUE*` result (this server neither applied nor queued it, e.g. under load). Filling again and sending
 * once more is safe, but only for a send of a single transaction: after the first of several landed, filling all again
 * would send it twice.
 */
export const isSequenceContention = (error: Error) =>
  /tefPAST_SEQ|telCAN_NOT_QUEUE/i.test(error.message);

// One autofill for the whole batch: later transactions take the next Sequences and share the first LastLedgerSequence.
// A result other than tesSUCCESS throws LedgerRefused, so callers only handle the happy path.
export const signAndSubmitAll = async (
  client: RpcClient,
  txs: ReadonlyArray<TxJson>,
  { confirmMainnet, sign = signWithWallet }: { confirmMainnet: boolean; sign?: SignAll },
): Promise<[SubmitAndWaitResult, ...Array<SubmitAndWaitResult>]> => {
  if (txs.length === 0 || txs.length > MAX_SIGNED_TOGETHER) {
    throw new Error(`Send between 1 and ${MAX_SIGNED_TOGETHER} transactions at a time.`);
  }

  const meant = await Promise.all(txs.map((tx) => priceFinish(client, withMeaning(tx))));
  const first = await autofill(client, meant[0]);

  // Before the mainnet prompt: nobody should be asked to confirm what the ledger will refuse. Only the first
  // transaction can be dry-run; later ones depend on it being applied (their Sequence is still in the future).
  await preflight(client, first);

  if (confirmMainnet) {
    await askMainnet(txs);
  }

  // Later transactions share the first one's Fee only when it is the network's plain fee; if the first carries its own
  // (an EscrowFinish with a fulfillment costs 33+ base fees, `finishFee`), a later one without a Fee is priced by itself.
  const ownFee = meant[0].Fee !== undefined;

  const filled = await Promise.all(
    meant.map(async (tx, index) => {
      if (index === 0) {
        return first;
      }

      const priced =
        tx.Fee !== undefined || !ownFee ? { Fee: first.Fee, ...tx } : await autofill(client, tx);

      return {
        ...priced,
        LastLedgerSequence: first.LastLedgerSequence,
        Sequence: Number(first.Sequence) + index,
      };
    }),
  );

  const blobs = await sign(filled);

  // Every blob reaches the node before any wait: validating them one by one (a ledger each) would let the shared
  // LastLedgerSequence pass before the tail of a long batch. submitAndWait then resubmits (tefALREADY) and waits.
  // A failed hand-off is left to that resubmission to report.
  for (const blob of blobs.length > 1 ? blobs : []) {
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await submit(client, blob).catch(() => null);
  }

  // Every blob is already with the node, so a transaction that failed does not stop the others: all are waited for,
  // and the first failure is reported afterwards instead of hiding what the rest did.
  const results: Array<SubmitAndWaitResult> = [];
  let failure: string | null = null;

  try {
    for (const blob of blobs) {
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      const result = await submitAndWaitNamed(client, blob);

      if (result.transaction_result !== 'tesSUCCESS') {
        failure ??= result.transaction_result;
      }

      results.push(result);
    }
  } catch (error) {
    // A later wait timed out, but the earlier ones are validated and already moved the balance.
    if (results.length > 0) {
      announceSent();
    }

    throw error;
  }

  // One account's Sequences validate in order, so the last result's ledger is the newest.
  await awaitLedger(client, results.at(-1)?.tx.ledger_index);
  // Validated, success or not: a tec result still charged its fee.
  announceSent();

  if (failure !== null) {
    throw new LedgerRefused({ message: failure, results });
  }

  const [head, ...tail] = results;

  if (!head) {
    throw new Error('Signing returned no transactions.');
  }

  return [head, ...tail];
};

// One ceremony for up to 8 transactions of the connected wallet. A single transaction is sent plainly (a Batch needs
// two); the result per transaction is null when the batch skipped it.
const sendBatch = async (
  client: RpcClient,
  txs: ReadonlyArray<TxJson>,
  mode: BatchMode,
  confirmMainnet: boolean,
): Promise<Array<InnerResult>> => {
  if (txs.length === 1) {
    const [result] = await signAndSubmitAll(client, txs, { confirmMainnet });

    return [{ hash: result.hash, result: result.transaction_result }];
  }

  const account = readWallet()?.address;

  if (!account) {
    throw new Error(noWalletText());
  }

  return submitBatch(client, {
    account,
    inner: txs,
    mode,
    // Batch has no dry run (`simulate` refuses it), so the mainnet prompt is the last stop before signing.
    sign: async (batch) => {
      if (confirmMainnet) {
        await askMainnet(txs);
      }

      return signWithWallet(batch);
    },
  });
};

// The boxes a sent transaction touched are read on the next indexer tick (routes/api/ledger-touch.ts). Best effort:
// a lost touch only delays the totals to the quiet-box interval.
const touched = v.object({ Account: classicAddress, Destination: v.optional(classicAddress) });

const touchLedger = (txs: ReadonlyArray<TxJson>) => {
  const accounts = new Set<string>();

  for (const tx of txs) {
    const parsed = v.safeParse(touched, tx);

    if (parsed.success) {
      accounts.add(parsed.output.Account);

      if (parsed.output.Destination) {
        accounts.add(parsed.output.Destination);
      }
    }
  }

  if (accounts.size === 0) {
    return;
  }

  void fetchRoute('/api/ledger-touch', { body: { accounts: [...accounts] }, method: 'POST' }).catch(
    () => null,
  );
};

// `confirmed`: the caller already showed its own confirmation of this send, so mainnet does not ask a second time.
export const useSend = () => {
  const client = useClient();
  const preset = useNetwork();

  return useMemo(() => {
    const mainnet = isMainnet(preset);

    return {
      client,
      send: async (tx: TxJson, { confirmed = false }: { confirmed?: boolean } = {}) => {
        const result = (
          await signAndSubmitAll(client, [tx], { confirmMainnet: mainnet && !confirmed })
        )[0];

        touchLedger([tx]);

        return result;
      },
      // A basket's inner gifts are separate payments on the ledger; touching their boxes gets them read next tick.
      sendBatch: (txs: ReadonlyArray<TxJson>, mode: BatchMode) =>
        sendBatch(client, txs, mode, mainnet).finally(() => touchLedger(txs)),
    };
  }, [client, preset]);
};
