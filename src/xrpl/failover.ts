import { ClientError, type RpcClient } from 'xrp-dev/client';

const CATCH_UP_MS = 5000;
const LOOK_EVERY_MS = 250;

/**
 * Resolves once `client` reads at or past `ledgerIndex`, the ledger a send was validated in, or after a few seconds.
 * Clio answers `tx` with `validated: true` as soon as it has stored the transaction, but answers every 'validated'
 * read from its ledger range, which moves only after the whole ledger is written; a read made at once (a reload after
 * the send) shows the state before it. A node that answers both from one validated ledger costs one look. Never
 * throws: the send already succeeded.
 */
export const awaitLedger = async (client: RpcClient, ledgerIndex: unknown) => {
  if (typeof ledgerIndex !== 'number') {
    return;
  }

  const deadline = Date.now() + CATCH_UP_MS;

  for (;;) {
    // RequestOptions has only `signal`, so the rest of the budget becomes an abort; a timer, not AbortSignal.timeout,
    // so fake timers in tests drive it too.
    const stop = new AbortController();
    const timer = setTimeout(() => stop.abort(), deadline - Date.now());
    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    const read = await client
      .request<{ ledger_index?: unknown }>(
        'ledger',
        { ledger_index: 'validated' },
        { signal: stop.signal },
      )
      .catch(() => null)
      .finally(() => clearTimeout(timer));

    if (
      typeof read?.ledger_index !== 'number' ||
      read.ledger_index >= ledgerIndex ||
      Date.now() + LOOK_EVERY_MS > deadline
    ) {
      return;
    }

    // react-doctor-disable-next-line react-doctor/async-await-in-loop
    await new Promise((resolve) => setTimeout(resolve, LOOK_EVERY_MS));
  }
};

// A node that did not answer is skipped. An answer from rippled (actNotFound, tecNO_DST) is a result, not an outage,
// except the ones about the node's own state: load shedding and not being synced.
const UNREACHABLE = new Set<ClientError['reason']>([
  'bad_json',
  'closed',
  'http',
  'no_result',
  'timeout',
  'too_large',
]);

// lgrNotFound: asked for the ledger a transaction just validated in, this node has not caught up to it yet.
// unknownCmd: the method exists only on Clio (mpt_holders); mainnet's xrplcluster.com and testnet's s.altnet are rippled.
const NODE_CONDITION =
  /too much load|slowDown|tooBusy|noCurrent|noNetwork|noClosed|amendmentBlocked|lgrNotFound|ledgerNotFound|unknownCmd|Unknown method/i;

const nodeUnavailable = (error: ClientError) =>
  UNREACHABLE.has(error.reason) ||
  (error.reason === 'rippled_error' && NODE_CONDITION.test(error.message));

/**
 * A definite "no such transaction" from a node. xrp-dev builds the message as `${method}: ${error_message ?? error}`,
 * so rippled's and Clio's txnNotFound arrives as "tx: Transaction not found.", without the code.
 */
export const isTxNotFound = (error: unknown) =>
  error instanceof ClientError &&
  error.reason === 'rippled_error' &&
  /txnNotFound|Transaction not found/i.test(error.message);

export const failoverClient = (nodes: ReadonlyArray<RpcClient>): RpcClient => ({
  async request<T>(...args: Parameters<RpcClient['request']>): Promise<T> {
    let lastError: unknown;

    for (const node of nodes) {
      try {
        return await node.request<T>(...args);
      } catch (error) {
        if (!(error instanceof ClientError) || !nodeUnavailable(error)) {
          throw error;
        }

        lastError = error;
      }
    }

    throw lastError;
  },
});
