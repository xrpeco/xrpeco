import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { mapLimit } from '../lib/mapLimit.ts';
import { readObjects } from './account.ts';
import { rippleDate, rippleTime } from './rippleTime.ts';

const ESCROW_TERM_SECONDS = 365 * 24 * 60 * 60;

/** 160-bit XRPL currency code for RLUSD ("RLUSD" padded with zero bytes). */
export const RLUSD_CURRENCY = '524C555344000000000000000000000000000000';

/** Ripple's RLUSD issuer on XRPL Testnet (docs.ripple.com/products/stablecoin/developer-resources/rlusd-on-the-xrpl). */
export const RLUSD_TESTNET_ISSUER = 'rpcFL7MzZvGYFCihoUx9nrhhgAp4nSDdvG';

/** Ripple's RLUSD issuer on XRPL mainnet (docs.ripple.com/products/stablecoin/overview/token-addresses). */
export const RLUSD_MAINNET_ISSUER = 'rMxCKbEDwqr76QuheSUMdEGf4B9xJ8m5De';

const issuedAmount = v.object({
  currency: v.string(),
  issuer: v.string(),
  value: v.string(),
});

export type IssuedAmount = v.InferOutput<typeof issuedAmount>;

type EscrowAmount = string | IssuedAmount;

/**
 * An RLUSD amount of `issuer`'s. A number is dollars and cents and is rounded to 2 places; pass a string for an exact
 * value. There is no default issuer: the testnet one is not the mainnet one.
 */
export const rlusdAmount = (value: number | string, issuer: string): IssuedAmount => ({
  currency: RLUSD_CURRENCY,
  issuer,
  value: v.is(v.number(), value) ? String(Number(value.toFixed(2))) : value,
});

export const escrowDrops = (amount: EscrowAmount): bigint =>
  v.is(v.string(), amount) ? BigInt(amount) : 0n;

export const formatEscrowAmount = (
  amount: EscrowAmount,
  formatXrpFn: (drops: bigint) => string,
): string => {
  if (v.is(v.string(), amount)) {
    return `${formatXrpFn(BigInt(amount))} XRP`;
  }

  const label = amount.currency === RLUSD_CURRENCY ? 'RLUSD' : amount.currency;

  return `${amount.value} ${label}`;
};

/** Base fees an EscrowFinish with this fulfillment costs: 33 + ⌊bytes / 16⌋ (the fulfillment is hex, 2 chars a byte). */
export const finishFeeUnits = (fulfillment: string) => 33 + Math.floor(fulfillment.length / 32);

// 15 drops/unit gives headroom for a busy ledger.
export const finishFee = (fulfillment: string, baseDrops = 15n) => {
  const units = BigInt(finishFeeUnits(fulfillment));
  const drops = units * baseDrops;

  return String(drops > 500n ? drops : 500n);
};

const escrowEntry = v.object({
  Account: v.string(),
  Amount: v.union([v.string(), issuedAmount]),
  CancelAfter: v.optional(v.number()),
  Condition: v.optional(v.string()),
  Destination: v.string(),
  FinishAfter: v.optional(v.number()),
  PreviousTxnID: v.string(),
  // Set by fixIncludeKeyletFields on escrows created after it: the Sequence (or Ticket) that names the escrow.
  Sequence: v.optional(v.number()),
});

export type Escrow = v.InferOutput<typeof escrowEntry> & { sequence: number };

const escrowParties = v.object({
  Account: v.string(),
  Amount: v.union([v.string(), issuedAmount]),
  Destination: v.string(),
});

const escrowNode = v.union([
  v.object({
    CreatedNode: v.object({ LedgerEntryType: v.literal('Escrow'), NewFields: escrowParties }),
  }),
  v.object({
    DeletedNode: v.object({ LedgerEntryType: v.literal('Escrow'), FinalFields: escrowParties }),
  }),
]);

const affected = v.object({ AffectedNodes: v.array(v.unknown()) });

/**
 * The money an EscrowCreate locked, an EscrowFinish released or an EscrowCancel returned, read from the Escrow node
 * its meta created or deleted (the finish and cancel name only Owner and OfferSequence). `to` is who receives it:
 * the destination, or the owner on a cancel. Null for any other transaction.
 */
export const escrowMove = (type: string, meta: unknown) => {
  if (!['EscrowCancel', 'EscrowCreate', 'EscrowFinish'].includes(type) || !v.is(affected, meta)) {
    return null;
  }

  const node = meta.AffectedNodes.find((n) => v.is(escrowNode, n));

  if (!v.is(escrowNode, node)) {
    return null;
  }

  const { Account, Amount, Destination } =
    'CreatedNode' in node ? node.CreatedNode.NewFields : node.DeletedNode.FinalFields;

  return {
    amount: Amount,
    destination: Destination,
    owner: Account,
    to: type === 'EscrowCancel' ? Account : Destination,
  };
};

export type EscrowMove = NonNullable<ReturnType<typeof escrowMove>>;

const createdBy = v.object({
  Sequence: v.number(),
  TicketSequence: v.optional(v.number()),
});

// Without that field, the id is the Sequence (or Ticket) of the EscrowCreate, which only the creating transaction
// knows. An escrow is never modified, so its PreviousTxnID stays that EscrowCreate and the answer never changes.
const sequences = new Map<string, Promise<number>>();

const escrowSequence = (client: RpcClient, hash: string) => {
  const known = sequences.get(hash);

  if (known) {
    return known;
  }

  const lookup = client
    .request<{ tx_json?: unknown }>('tx', { transaction: hash })
    .then((result) => {
      // API v2 nests the transaction in `tx_json`; v1 returns it at the top level.
      const tx = v.parse(createdBy, result.tx_json ?? result);

      return tx.Sequence === 0 && tx.TicketSequence !== undefined ? tx.TicketSequence : tx.Sequence;
    });

  sequences.set(hash, lookup);
  lookup.catch(() => sequences.delete(hash));

  return lookup;
};

// Public nodes rate-limit a burst of one `tx` per pledge.
export const LOOKUP_CONCURRENCY = 8;

export const readEscrows = async (
  client: RpcClient,
  account: string,
  keep: (escrow: v.InferOutput<typeof escrowEntry>) => boolean,
): Promise<Array<Escrow>> => {
  const entries = (await readObjects(client, account, 'escrow')).flatMap((object) => {
    const parsed = v.safeParse(escrowEntry, object);

    return parsed.success && keep(parsed.output) ? [parsed.output] : [];
  });

  return mapLimit(entries, LOOKUP_CONCURRENCY, async (entry) => ({
    ...entry,
    sequence: entry.Sequence ?? (await escrowSequence(client, entry.PreviousTxnID)),
  }));
};

/**
 * One escrow by its owner and the Sequence that created it, as the ledger holds it now. Null when it cannot be read:
 * no signal, a node that does not answer, or an escrow already finished or cancelled.
 */
export const readEscrowEntry = async (
  client: RpcClient,
  owner: string,
  sequence: number,
): Promise<Escrow | null> => {
  try {
    const { node } = await client.request<{ node: unknown }>('ledger_entry', {
      escrow: { owner, seq: sequence },
      ledger_index: 'validated',
    });

    return { ...v.parse(escrowEntry, node), sequence };
  } catch {
    return null;
  }
};

type EscrowCreateInput = {
  account: string;
  condition?: string;
  destination: string;
  finishAfter?: Date;
  memos?: Array<{ Memo: { MemoData: string; MemoFormat?: string; MemoType: string } }>;
  now: Date;
  termSeconds?: number;
} & ({ amount: EscrowAmount } | { drops: bigint });

export const escrowCreateTx = (input: EscrowCreateInput): TxJson => {
  const {
    account,
    condition,
    destination,
    finishAfter,
    memos,
    now,
    termSeconds = ESCROW_TERM_SECONDS,
  } = input;

  const tx: TxJson = {
    Account: account,
    Amount: 'amount' in input ? input.amount : String(input.drops),
    CancelAfter: rippleTime(now) + termSeconds,
    Destination: destination,
    TransactionType: 'EscrowCreate',
  };

  if (condition) {
    tx.Condition = condition;
  }

  if (finishAfter) {
    tx.FinishAfter = rippleTime(finishAfter);
  }

  if (memos && memos.length > 0) {
    tx.Memos = memos;
  }

  return tx;
};

/** TrustSet allowing a wallet to hold RLUSD from `issuer` (the network's: `rlusdIssuer(network)`). */
export const trustSetRlusdTx = ({
  account,
  issuer,
  limit = '100000',
}: {
  account: string;
  issuer: string;
  limit?: string;
}): TxJson => ({
  Account: account,
  LimitAmount: rlusdAmount(limit, issuer),
  TransactionType: 'TrustSet',
});

/** `offline`: signed with no signal on a Ticket, naming the credential DepositAuth asks of a proxy. */
export const escrowFinishTx = (
  account: string,
  escrow: Pick<Escrow, 'Account' | 'Condition' | 'sequence'>,
  fulfillment?: string,
  offline?: { credentialId: string; ticket: number },
): TxJson => {
  const tx: TxJson = {
    Account: account,
    OfferSequence: escrow.sequence,
    Owner: escrow.Account,
    TransactionType: 'EscrowFinish',
  };

  if (escrow.Condition && fulfillment) {
    tx.Condition = escrow.Condition;
    tx.Fee = finishFee(fulfillment);
    tx.Fulfillment = fulfillment;
  }

  if (offline) {
    tx.CredentialIDs = [offline.credentialId];
    tx.Sequence = 0;
    tx.TicketSequence = offline.ticket;
  }

  return tx;
};

export const escrowCancelTx = (account: string, escrow: Escrow): TxJson => ({
  Account: account,
  OfferSequence: escrow.sequence,
  Owner: escrow.Account,
  TransactionType: 'EscrowCancel',
});

export const cancelDate = (escrow: Escrow) =>
  escrow.CancelAfter === undefined ? null : rippleDate(escrow.CancelAfter);

export const finishDate = (escrow: Escrow) =>
  escrow.FinishAfter === undefined ? null : rippleDate(escrow.FinishAfter);

// The ledger compares CancelAfter with the parent ledger's close time, which trails the wall clock by a few seconds: an
// EscrowCancel sent right at CancelAfter can still fail with tecNO_PERMISSION.
export const CANCEL_MARGIN_SECONDS = 10;

/**
 * Whether an escrow whose CancelAfter is `cancelAfterUnix` (Unix seconds) can be cancelled by `nowUnix`, once it has
 * been expired for more than `graceSeconds`. The default is the ledger-clock margin alone.
 */
export const canCancelEscrow = (
  cancelAfterUnix: number,
  nowUnix: number,
  graceSeconds = CANCEL_MARGIN_SECONDS,
) => nowUnix > cancelAfterUnix + graceSeconds;
