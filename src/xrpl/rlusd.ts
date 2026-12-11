import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import type { FlowDirection } from '../../db/schema.ts';
import { isMissing } from './account.ts';
import {
  type Escrow,
  RLUSD_CURRENCY,
  RLUSD_MAINNET_ISSUER,
  RLUSD_TESTNET_ISSUER,
  rlusdAmount,
} from './escrow.ts';
import { utf8 } from './hex.ts';
import { type AccountTxEntry, dateOf, decodeMessage, MESSAGE_MAX } from './ledger.ts';
import { GIFT_PURPOSE, type GiftPurpose, memo } from './meaning.ts';

// Gifts in RLUSD (docs/transactions.md). A donation box takes them once its owner opened a trust line to the RLUSD
// issuer (`trustSetRlusdTx`, limit 100,000 by default). Flow stays XRP-only; RLUSD has its own flows and totals, and
// the two are never added together.

/** The RLUSD issuer of a network, or null where there is none (a box on that network takes XRP only). */
export const rlusdIssuer = (network: string): string | null =>
  network === 'xrpl:testnet'
    ? RLUSD_TESTNET_ISSUER
    : network === 'xrpl:mainnet'
      ? RLUSD_MAINNET_ISSUER
      : null;

/**
 * True only for RLUSD from the official issuer (`rlusdIssuer`; null on a network without one). Anyone can issue a token
 * named RLUSD; the code alone proves nothing.
 */
export const isOfficialRlusd = (
  token: { currency: string; issuer: string },
  issuer: string | null,
): boolean => token.currency === RLUSD_CURRENCY && token.issuer === issuer;

const MICRO_DIGITS = 6;
const MAX_EXPONENT = 100;

/**
 * An IOU value as millionths of RLUSD. The ledger writes values as decimals or with an exponent ("1.5e-7"); anything
 * finer than a millionth is cut off, and a value that is not a number is null.
 */
export const toMicro = (value: string): bigint | null => {
  const parts = /^(-?)(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/.exec(value);

  if (!parts) {
    return null;
  }

  const [, sign, whole, fraction = '', exponent = '0'] = parts;

  if (Math.abs(Number(exponent)) > MAX_EXPONENT) {
    return null;
  }

  const digits = BigInt(whole + fraction);
  const shift = MICRO_DIGITS + Number(exponent) - fraction.length;
  const magnitude = shift >= 0 ? digits * 10n ** BigInt(shift) : digits / 10n ** BigInt(-shift);

  return sign ? -magnitude : magnitude;
};

/** Millionths as "12.345" (no trailing zeros), for the totals and the CSV. */
export const formatMicro = (micro: bigint): string => {
  const sign = micro < 0n ? '-' : '';
  const absolute = micro < 0n ? -micro : micro;
  const whole = absolute / 10n ** BigInt(MICRO_DIGITS);
  const fraction = (absolute % 10n ** BigInt(MICRO_DIGITS)).toString().padStart(MICRO_DIGITS, '0');
  const trimmed = fraction.replace(/0+$/, '');

  return `${sign}${whole}${trimmed ? `.${trimmed}` : ''}`;
};

export type RlusdFlow = {
  /** Ledger close time in Unix ms (converted from close_time_iso or tx.date Ripple seconds). */
  closedAt: number | null;
  counterparty: string;
  direction: FlowDirection;
  hash: string;
  ledger?: number;
  message: string | null;
  /** Millionths of RLUSD that reached (in) or left (out) the account. */
  micro: bigint;
  purpose?: number;
  sourceTag?: number;
};

const lineEnd = v.object({ currency: v.string(), issuer: v.string() });

const lineFields = v.object({
  Balance: v.object({ currency: v.string(), value: v.string() }),
  HighLimit: lineEnd,
  LowLimit: lineEnd,
});

const lineNode = v.union([
  v.object({
    ModifiedNode: v.object({
      FinalFields: lineFields,
      LedgerEntryType: v.literal('RippleState'),
      PreviousFields: v.optional(
        v.object({ Balance: v.optional(v.object({ value: v.string() })) }),
      ),
    }),
  }),
  v.object({
    CreatedNode: v.object({ LedgerEntryType: v.literal('RippleState'), NewFields: lineFields }),
  }),
]);

const settledPayment = v.object({
  meta: v.object({
    AffectedNodes: v.array(v.looseObject({})),
    TransactionResult: v.literal('tesSUCCESS'),
  }),
  validated: v.literal(true),
});

const lineOf = (node: v.InferOutput<typeof lineNode>) =>
  'CreatedNode' in node
    ? { fields: node.CreatedNode.NewFields, previous: '0' }
    : {
        fields: node.ModifiedNode.FinalFields,
        previous:
          node.ModifiedNode.PreviousFields?.Balance?.value ??
          node.ModifiedNode.FinalFields.Balance.value,
      };

/**
 * How many millionths of RLUSD `account`'s trust line to `issuer` gained (positive) or lost, read from the
 * transaction's own metadata. The line's balance is what moved, so the amount named in the Payment (an `issuer` that
 * is the sender or the receiver, a partial payment) does not matter, and an IOU of the same code from another issuer
 * sits on another line and counts for nothing.
 */
const lineChange = (nodes: ReadonlyArray<unknown>, account: string, issuer: string): bigint => {
  let change = 0n;

  for (const raw of nodes) {
    const parsed = v.safeParse(lineNode, raw);

    if (!parsed.success) {
      continue;
    }

    const { fields, previous } = lineOf(parsed.output);
    const ends = [fields.LowLimit.issuer, fields.HighLimit.issuer];
    const now = toMicro(fields.Balance.value);
    const before = toMicro(previous);

    if (
      fields.Balance.currency !== RLUSD_CURRENCY ||
      !ends.includes(account) ||
      !ends.includes(issuer) ||
      now === null ||
      before === null
    ) {
      continue;
    }

    // A line's balance is the low account's: positive means the low account holds RLUSD.
    change += fields.LowLimit.issuer === account ? now - before : before - now;
  }

  return change;
};

/** The RLUSD Payments to or from `account` in its account_tx entries, counted by what its trust line to `issuer` moved. */
export const toRlusdFlows = (
  account: string,
  entries: ReadonlyArray<AccountTxEntry>,
  issuer: string,
): Array<RlusdFlow> =>
  entries.flatMap((entry) => {
    const tx = entry.tx_json ?? entry.tx;
    const hash = entry.hash ?? tx?.hash;
    const settled = v.safeParse(settledPayment, entry);

    if (!tx || hash === undefined || !settled.success || tx.TransactionType !== 'Payment') {
      return [];
    }

    const incoming = tx.Destination === account;

    if (tx.Account === tx.Destination || (!incoming && tx.Account !== account)) {
      return [];
    }

    const change = lineChange(settled.output.meta.AffectedNodes, account, issuer);
    const micro = incoming ? change : -change;

    if (micro <= 0n) {
      return [];
    }

    const ledger = entry.ledger_index ?? tx.ledger_index;

    const flow: RlusdFlow = {
      closedAt: dateOf(entry.close_time_iso, tx.date),
      counterparty: (incoming ? tx.Account : tx.Destination) ?? '',
      direction: incoming ? 'in' : 'out',
      hash,
      message: decodeMessage(tx.Memos),
      micro,
      purpose: tx.DestinationTag,
      sourceTag: tx.SourceTag,
    };

    return [ledger === undefined ? flow : { ...flow, ledger }];
  });

/**
 * `frozen`: the issuer froze the line, so the account can no longer send this RLUSD (it can still receive it).
 * `deepFrozen` (XLS-77): either side deep-froze it, so the account cannot receive it from others either.
 */
type RlusdLine = { balance: bigint; deepFrozen: boolean; frozen: boolean; limit: bigint };

const lineAnswer = v.object({
  lines: v.array(
    v.object({
      balance: v.string(),
      currency: v.string(),
      deep_freeze: v.optional(v.boolean()),
      deep_freeze_peer: v.optional(v.boolean()),
      freeze_peer: v.optional(v.boolean()),
      limit: v.string(),
    }),
  ),
});

/** The account's RLUSD trust line to `issuer` (millionths), or null when it has none or does not exist. */
export const readRlusdLine = async (
  client: RpcClient,
  account: string,
  issuer: string,
): Promise<RlusdLine | null> => {
  try {
    const answer = v.parse(
      lineAnswer,
      await client.request('account_lines', { account, ledger_index: 'validated', peer: issuer }),
    );

    const line = answer.lines.find((item) => item.currency === RLUSD_CURRENCY);
    const balance = line ? toMicro(line.balance) : null;
    const limit = line ? toMicro(line.limit) : null;

    return line && balance !== null && limit !== null
      ? {
          balance,
          deepFrozen: line.deep_freeze === true || line.deep_freeze_peer === true,
          frozen: line.freeze_peer === true,
          limit,
        }
      : null;
  } catch (error) {
    if (error instanceof Error && isMissing(error)) {
      return null;
    }

    throw error;
  }
};

/** Whether a box with this line can take `micro` more RLUSD: the line exists, is not deep-frozen, and has room. */
export const lineTakes = (line: RlusdLine | null, micro: bigint): boolean =>
  line !== null && !line.deepFrozen && line.limit - line.balance >= micro;

/** Millionths of RLUSD an escrow holds, or 0n for XRP and for any token that is not this issuer's RLUSD (an escrow anyone can create must not pass a fake "RLUSD" into the totals). */
export const escrowMicro = (amount: Escrow['Amount'], issuer: string): bigint =>
  v.is(v.string(), amount) || amount.currency !== RLUSD_CURRENCY || amount.issuer !== issuer
    ? 0n
    : (toMicro(amount.value) ?? 0n);

/** An escrow worth showing in a fund: XRP, or RLUSD from this network's issuer. Anyone can create an escrow with the
 * fund's public Condition in a token of their own, which would only fail inside a Batch and clutter its results. */
export const isFundAmount = (amount: Escrow['Amount'], issuer: string | null): boolean =>
  v.is(v.string(), amount) || (issuer !== null && escrowMicro(amount, issuer) > 0n);

// XLS-85: an issuer's tokens can be locked in an escrow only while the issuer's account has this flag.
const LSF_ALLOW_TRUST_LINE_LOCKING = 1 << 30; // 0x40000000

/**
 * Whether `issuer` lets its token be escrowed, read from its account flags. Read at run time instead of by network:
 * testnet's RLUSD issuer sets the flag, mainnet's does not at the time of writing, and the day it does this starts to say yes.
 */
const lockAllowed = async (client: RpcClient, issuer: string): Promise<boolean> => {
  try {
    const { account_data } = v.parse(
      v.object({ account_data: v.object({ Flags: v.number() }) }),
      await client.request('account_info', { account: issuer, ledger_index: 'validated' }),
    );

    return (account_data.Flags & LSF_ALLOW_TRUST_LINE_LOCKING) !== 0;
  } catch (error) {
    if (error instanceof Error && isMissing(error)) {
      return false;
    }

    throw error;
  }
};

/** Why an RLUSD escrow to a box cannot be made now, in the order a donor can act on it. */
export type EscrowBlocker = 'no-issuer' | 'locking-off' | 'box-line' | 'donor-balance';

/** What the ledger says about an RLUSD escrow from `donor` to `box`. None of it depends on the amount. */
type EscrowFacts = {
  boxLine: RlusdLine | null;
  donorLine: RlusdLine | null;
  locking: boolean;
};

/** Read once per box and donor, then `escrowBlocker` answers for every amount typed; null where the network has no RLUSD. */
export const readEscrowFacts = async (
  client: RpcClient,
  { box, donor, network }: { box: string; donor: string; network: string },
): Promise<EscrowFacts | null> => {
  const issuer = rlusdIssuer(network);

  if (issuer === null) {
    return null;
  }

  const [locking, boxLine, donorLine] = await Promise.all([
    lockAllowed(client, issuer),
    readRlusdLine(client, box, issuer),
    readRlusdLine(client, donor, issuer),
  ]);

  return { boxLine, donorLine, locking };
};

/**
 * Everything that stops an RLUSD pledge, so the form can say why in one line: the network has no RLUSD, the issuer does
 * not allow locking, the box's line is deep-frozen (it could never finish), or the donor holds less than the amount
 * (locked tokens leave the balance). The box needs no line beforehand: the issuer requires no authorization, so the
 * box's own EscrowFinish creates the line without checking a limit (xrpl.org Escrow, Token Escrow).
 */
export const escrowBlocker = (facts: EscrowFacts | null, micro: bigint): EscrowBlocker | null => {
  if (facts === null) {
    return 'no-issuer';
  }

  if (!facts.locking) {
    return 'locking-off';
  }

  if (facts.boxLine?.deepFrozen) {
    return 'box-line';
  }

  return facts.donorLine !== null && !facts.donorLine.frozen && facts.donorLine.balance >= micro
    ? null
    : 'donor-balance';
};

const rlusdValue = v.pipe(v.string(), v.regex(/^\d{1,12}(\.\d{1,6})?$/));

/** What a person typed as an RLUSD amount: the shape `rlusdGiftPayment` accepts, above zero, as millionths. */
export const parseRlusd = (text: string): bigint | null => {
  const trimmed = text.trim();
  const micro = v.is(rlusdValue, trimmed) ? toMicro(trimmed) : null;

  return micro !== null && micro > 0n ? micro : null;
};

/**
 * A donation Payment in RLUSD, like `giftPayment` for XRP: the DestinationTag is the purpose, the memo names the box and
 * carries the note, the InvoiceID marks one form submission (a mark only, as in `giftPayment`). No tfPartialPayment, so the ledger delivers all of it or
 * fails (and a sender who sets the flag anyway is counted by what arrived).
 */
export const rlusdGiftPayment = ({
  account,
  box,
  destination,
  issuer,
  message,
  nonce,
  purpose = 'general',
  sendMax,
  value,
}: {
  account: string;
  box: string;
  destination: string;
  issuer: string;
  message?: string;
  nonce: string;
  purpose?: GiftPurpose;
  // Set when the donor pays in XRP: the most drops the ledger may spend, with no Paths.
  sendMax?: string;
  value: string;
}): TxJson => {
  const amount = v.parse(rlusdValue, value);

  if (toMicro(amount) === 0n) {
    throw new Error('A gift needs an amount above zero.');
  }

  const note = message?.trim().slice(0, MESSAGE_MAX);

  const payment: TxJson = {
    Account: account,
    Amount: rlusdAmount(amount, issuer),
    Destination: destination,
    DestinationTag: GIFT_PURPOSE[purpose],
    InvoiceID: bytesToHex(
      sha256(utf8(['xrp.eco/gift', account, box, 'RLUSD', amount, nonce].join('\n'))),
    ),
    Memos: [memo('gift', note ? { box, message: note } : { box })],
    TransactionType: 'Payment',
  };

  return sendMax === undefined ? payment : { ...payment, SendMax: sendMax };
};
