import * as v from 'valibot';
import { ClientError, type RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';

export type DestinationProblem = 'below_reserve' | 'deposit_auth' | 'needs_tag';

// Refusals of a Payment that come from the receiving account, so the UI can say what to do about them.
const destinationProblemOf = (result: string): DestinationProblem | null =>
  result === 'tecDST_TAG_NEEDED'
    ? 'needs_tag'
    : result === 'tecNO_DST_INSUF_XRP'
      ? 'below_reserve'
      : result === 'tecNO_PERMISSION'
        ? 'deposit_auth'
        : null;

export class DestinationError extends Error {
  constructor(readonly problem: DestinationProblem) {
    super(`The destination cannot receive this payment (${problem}).`);
  }
}

export class SimulationError extends Error {
  constructor(readonly result: string) {
    super(`The ledger would refuse this transaction (${result}).`);
  }
}

const simulateReply = v.object({ engine_result: v.string() });

/**
 * Asks the node to apply `tx` to the current ledger without keeping it (rippled `simulate`) and throws before anything
 * is signed when the ledger would refuse it. `tx` must be filled (Sequence or TicketSequence, Fee).
 */
export const preflight = async (client: RpcClient, tx: TxJson) => {
  let result: string;

  try {
    result = v.parse(
      simulateReply,
      await client.request('simulate', { tx_json: tx }),
    ).engine_result;
  } catch (error) {
    // Nodes that predate `simulate` answer unknownCmd; notImpl means the node cannot simulate this transaction type.
    // Sending still works in both cases, just without the dry run.
    if (error instanceof ClientError && /unknownCmd|notImpl|Unknown method/i.test(error.message)) {
      return;
    }

    throw error;
  }

  if (result === 'tesSUCCESS') {
    return;
  }

  const problem = tx.TransactionType === 'Payment' ? destinationProblemOf(result) : null;

  throw problem ? new DestinationError(problem) : new SimulationError(result);
};
