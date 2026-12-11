import * as v from 'valibot';
import {
  ClientError,
  type RpcClient,
  type SubmitAndWaitResult,
  submitAndWait,
} from 'xrp-dev/client';
import {
  type TxJson,
  decode,
  hashTransaction,
  signerMatchesAccount,
  verifyTransaction,
} from 'xrp-dev/codec';
import { announceQueued, exclusive, readEntries, saveOutbox } from '../lib/outbox.ts';
import { PAYMENT_OUTBOX_KEY } from '../lib/outboxKeys.ts';
import { notifyStored, readStoredJson, storedAtom } from '../lib/storage.ts';
import { type LedgerIndex, readObjects } from './account.ts';
import { RLUSD_CURRENCY, rlusdAmount } from './escrow.ts';
import { isTxNotFound } from './failover.ts';
import { memo, withMeaning } from './meaning.ts';
import { formatXrp } from './network.ts';
import { type CachedChannel, paymentChannelClaimTx, verifyChannelClaim } from './paychan.ts';
import { toMicro } from './rlusd.ts';
import { dropsString, hex, txHash } from './schemas.ts';
import { announceSent } from './sent.ts';

export const OFFLINE_MAX_DROPS = 20_000_000n;

/** Maximum RLUSD per offline Ticket payment (100 RLUSD in millionths). */
export const OFFLINE_MAX_RLUSD_MICRO = 100_000_000n;

/** Maximum MPT voucher units per offline Ticket payment. */
export const OFFLINE_MAX_MPT = 100_000n;
export const OFFLINE_FEE = '100';

/** The fee a payer picks before signing when the network is congested: Fee cannot be raised after signing. */
export const OFFLINE_FEE_CONGESTED = '1000';

/** The most Fee a receiver accepts on a carried QR, so one cannot burn the signer's XRP in fees. */
export const OFFLINE_FEE_MAX_DROPS = BigInt(OFFLINE_FEE_CONGESTED);
export const TICKET_BATCH = 5;

export const PARTIAL_PAYMENT = 0x00_02_00_00;

/** A TicketCreate for `count` Tickets (a batch of TICKET_BATCH by default), each holding one owner reserve until used. */
export const ticketCreateTx = (account: string, count = TICKET_BATCH): TxJson => ({
  Account: account,
  TicketCount: count,
  TransactionType: 'TicketCreate',
});

/**
 * Uses up a Ticket nobody signed for, which gives its reserve back. It is no way to void a QR that is already signed:
 * the device that signed it sends the payment the moment it has signal, before its owner could send this.
 */
export const ticketCancelTx = (account: string, ticket: number): TxJson => ({
  Account: account,
  Memos: [memo('void', { ticket })],
  Sequence: 0,
  TicketSequence: ticket,
  TransactionType: 'AccountSet',
});

export const buildOfflinePayment = ({
  account,
  destination,
  destinationTag,
  fee = OFFLINE_FEE,
  drops,
  ticket,
}: {
  account: string;
  destination: string;
  destinationTag?: number | null;
  fee?: string;
  drops: bigint;
  ticket: number;
}): TxJson => {
  const tx: TxJson = {
    Account: account,
    Amount: String(drops),
    Destination: destination,
    Fee: fee,
    Sequence: 0,
    TicketSequence: ticket,
    TransactionType: 'Payment',
  };

  if (destinationTag !== undefined && destinationTag !== null) {
    tx.DestinationTag = destinationTag;
  }

  return withMeaning(tx);
};

/** What a shop's QR shows: its address, with the XRP amount (read by `parseXrplAddress`) once the shop enters one. */
export const paymentRequestUri = (address: string, drops: bigint | null) =>
  drops === null ? address : `xrpl:${address}?amount=${formatXrp(drops)}`;

/**
 * The channel destination's own PaymentChannelClaim, signed on a Ticket like an offline payment, so whoever reaches
 * signal first can carry it to the ledger. The shop runs TicketCreate beforehand while it still has signal.
 */
export const buildOfflineChannelClaim = ({
  fee = OFFLINE_FEE,
  ticket,
  ...claim
}: Parameters<typeof paymentChannelClaimTx>[0] & { fee?: string; ticket: number }): TxJson =>
  withMeaning({
    ...paymentChannelClaimTx(claim),
    Fee: fee,
    Sequence: 0,
    TicketSequence: ticket,
  });

export const buildOfflineRlusdPayment = ({
  account,
  destination,
  destinationTag,
  fee = OFFLINE_FEE,
  issuer,
  ticket,
  value,
}: {
  account: string;
  destination: string;
  destinationTag?: number | null;
  fee?: string;
  issuer: string;
  ticket: number;
  value: string;
}): TxJson => {
  const tx: TxJson = {
    Account: account,
    Amount: rlusdAmount(value, issuer),
    Destination: destination,
    Fee: fee,
    Sequence: 0,
    TicketSequence: ticket,
    TransactionType: 'Payment',
  };

  if (destinationTag !== undefined && destinationTag !== null) {
    tx.DestinationTag = destinationTag;
  }

  return withMeaning(tx);
};

export const buildOfflineMptPayment = ({
  account,
  destination,
  destinationTag,
  fee = OFFLINE_FEE,
  issuanceId,
  ticket,
  value,
}: {
  account: string;
  destination: string;
  destinationTag?: number | null;
  fee?: string;
  issuanceId: string;
  ticket: number;
  value: string;
}): TxJson => {
  const tx: TxJson = {
    Account: account,
    Amount: { mpt_issuance_id: issuanceId.toUpperCase(), value },
    Destination: destination,
    Fee: fee,
    Sequence: 0,
    TicketSequence: ticket,
    TransactionType: 'Payment',
  };

  if (destinationTag !== undefined && destinationTag !== null) {
    tx.DestinationTag = destinationTag;
  }

  return withMeaning(tx);
};

export type OfflineRejectReason =
  | 'unreadable'
  | 'bad_signature'
  | 'not_payment'
  | 'not_for_me'
  | 'unsupported_asset'
  | 'over_limit'
  | 'no_ticket'
  | 'not_destination'
  | 'fee_too_high'
  | 'duplicate';

// A `claim` is a proxy's EscrowFinish: anyone may relay it, it moves no XRP of theirs, so it has no `drops` to count.
// It says whose escrow it finishes (`owner`, `offerSequence`), so the relayer can see what they are sending on.
export type OfflineAsset =
  | { kind: 'rlusd'; value: string }
  | { issuanceId: string; kind: 'mpt'; value: string };

export type OfflineCheck =
  | {
      asset?: OfflineAsset;
      drops: bigint;
      from: string;
      hash: string;
      kind: 'payment';
      ok: true;
      ticket: number;
    }
  | {
      drops: bigint;
      from: string;
      hash: string;
      kind: 'claim';
      offerSequence: number;
      ok: true;
      owner: string;
      ticket: number;
    }
  | {
      balanceDrops: bigint;
      channelId: string;
      drops: bigint;
      from: string;
      hash: string;
      kind: 'channel';
      ok: true;
      ticket: number;
    }
  | { ok: false; reason: OfflineRejectReason };

const payment = v.object({
  Account: v.string(),
  AccountTxnID: v.optional(v.unknown()),
  Amount: v.optional(v.unknown()),
  Delegate: v.optional(v.unknown()),
  DeliverMin: v.optional(v.unknown()),
  Destination: v.optional(v.string()),
  Fee: v.optional(v.unknown()),
  Flags: v.optional(v.number()),
  LastLedgerSequence: v.optional(v.number()),
  NetworkID: v.optional(v.unknown()),
  Paths: v.optional(v.unknown()),
  SendMax: v.optional(v.unknown()),
  Sequence: v.optional(v.number()),
  TicketSequence: v.optional(v.number()),
  TransactionType: v.literal('Payment'),
});

const escrowFinish = v.object({
  Account: v.string(),
  AccountTxnID: v.optional(v.unknown()),
  Condition: v.string(),
  CredentialIDs: v.pipe(v.array(v.string()), v.minLength(1)),
  Delegate: v.optional(v.unknown()),
  Fee: v.optional(v.unknown()),
  Fulfillment: v.string(),
  LastLedgerSequence: v.optional(v.number()),
  NetworkID: v.optional(v.unknown()),
  OfferSequence: v.number(),
  Owner: v.string(),
  Sequence: v.optional(v.number()),
  TicketSequence: v.optional(v.number()),
  TransactionType: v.literal('EscrowFinish'),
});

// No Flags: tfClose or tfRenew would let a relayed QR close the channel instead of only collecting from it.
const channelClaim = v.object({
  Account: v.string(),
  AccountTxnID: v.optional(v.unknown()),
  Amount: dropsString,
  Balance: dropsString,
  Channel: txHash,
  Delegate: v.optional(v.unknown()),
  Fee: v.optional(v.unknown()),
  Flags: v.optional(v.literal(0)),
  LastLedgerSequence: v.optional(v.number()),
  NetworkID: v.optional(v.unknown()),
  PublicKey: hex(66, 66),
  Sequence: v.optional(v.number()),
  Signature: hex(128, 150),
  TicketSequence: v.optional(v.number()),
  TransactionType: v.literal('PaymentChannelClaim'),
});

// What an offline QR may carry: a payment to the scanner, an accredited proxy's escrow claim (src/relief/offlineClaim.ts)
// or a shop's channel claim, the last two relayed by whoever has signal. Anything else could do more, so it is refused.
const offlineTx = v.variant('TransactionType', [payment, escrowFinish, channelClaim]);

const rlusdField = v.object({ currency: v.string(), issuer: v.string(), value: v.string() });

const mptField = v.object({
  mpt_issuance_id: v.pipe(v.string(), v.regex(/^[0-9A-F]{48}$/i)),
  value: v.pipe(v.string(), v.regex(/^[1-9]\d*$/)),
});

const passes = (check: () => boolean) => {
  try {
    return check();
  } catch {
    return false;
  }
};

const reject = (reason: OfflineRejectReason): OfflineCheck => ({ ok: false, reason });

// A Ticket transaction must carry Sequence: 0 (else temSEQ_AND_TICKET), and must not carry LastLedgerSequence,
// AccountTxnID or NetworkID (rippled refuses NetworkID on mainnet and testnet), any of which would let a signer
// pre-expire or invalidate an offline QR, nor Delegate, which moves Account's money on another key's signature.
const waitsOnTicket = (tx: v.InferOutput<typeof offlineTx>) =>
  tx.Sequence === 0 &&
  tx.LastLedgerSequence === undefined &&
  tx.AccountTxnID === undefined &&
  tx.NetworkID === undefined &&
  tx.Delegate === undefined;

export const checkOfflinePayment = (
  blob: string,
  {
    allowedMpts,
    allowedRlusdIssuer,
    channels,
    known,
    me,
    usedTickets,
  }: {
    allowedMpts?: ReadonlySet<string> | ReadonlyArray<string>;
    allowedRlusdIssuer?: string | null;
    /** Channels this device has read; a claim on one of them must come from its destination. */
    channels?: ReadonlyArray<Pick<CachedChannel, 'channelId' | 'destination'>>;
    known: ReadonlySet<string> | ReadonlyArray<string>;
    me: string;
    usedTickets?: ReadonlySet<string> | ReadonlyArray<string>;
  },
): OfflineCheck => {
  let json: TxJson;

  try {
    json = decode(blob);
  } catch {
    return reject('unreadable');
  }

  if (!passes(() => verifyTransaction(blob)) || !passes(() => signerMatchesAccount(blob))) {
    return reject('bad_signature');
  }

  const parsed = v.safeParse(offlineTx, json);

  if (!parsed.success) {
    return reject('not_payment');
  }

  const tx = parsed.output;
  const fee = v.safeParse(dropsString, tx.Fee);

  if (!fee.success || BigInt(fee.output) < 10n) {
    return reject('not_payment');
  }

  if (BigInt(fee.output) > OFFLINE_FEE_MAX_DROPS) {
    return reject('fee_too_high');
  }

  const ticket = tx.TicketSequence;

  if (ticket === undefined || !waitsOnTicket(tx)) {
    return reject('no_ticket');
  }

  const hash = hashTransaction(blob);

  const duplicate =
    new Set(known).has(hash) ||
    (usedTickets !== undefined && new Set(usedTickets).has(`${tx.Account}:${ticket}`));

  if (tx.TransactionType === 'EscrowFinish') {
    return duplicate
      ? reject('duplicate')
      : {
          drops: 0n,
          from: tx.Account,
          hash,
          kind: 'claim',
          offerSequence: tx.OfferSequence,
          ok: true,
          owner: tx.Owner,
          ticket,
        };
  }

  if (tx.TransactionType === 'PaymentChannelClaim') {
    // Only the channel destination's claim moves the payer's XRP. A relayer usually has not read the channel, so
    // the destination is checked when it is cached; otherwise the ledger refuses a wrong signer, at the signer's fee.
    const known = channels?.find((item) => item.channelId === tx.Channel);

    if (known && known.destination !== tx.Account) {
      return reject('not_destination');
    }

    const signed = passes(() =>
      verifyChannelClaim({
        amountDrops: BigInt(tx.Amount),
        channelId: tx.Channel,
        publicKey: tx.PublicKey,
        signature: tx.Signature,
      }),
    );

    if (!signed || BigInt(tx.Balance) > BigInt(tx.Amount)) {
      return reject('bad_signature');
    }

    return duplicate
      ? reject('duplicate')
      : {
          balanceDrops: BigInt(tx.Balance),
          channelId: tx.Channel,
          drops: 0n,
          from: tx.Account,
          hash,
          kind: 'channel',
          ok: true,
          ticket,
        };
  }

  if (tx.Destination !== me || tx.Account === me) {
    return reject('not_for_me');
  }

  const plain = tx.SendMax === undefined && tx.Paths === undefined && tx.DeliverMin === undefined;

  if (!plain || ((tx.Flags ?? 0) & PARTIAL_PAYMENT) !== 0) {
    return reject('unsupported_asset');
  }

  const amount = v.safeParse(dropsString, tx.Amount);

  if (amount.success) {
    if (amount.output === '0') {
      return reject('unsupported_asset');
    }

    const value = BigInt(amount.output);

    if (value > OFFLINE_MAX_DROPS) {
      return reject('over_limit');
    }

    if (duplicate) {
      return reject('duplicate');
    }

    return { drops: value, from: tx.Account, hash, kind: 'payment', ok: true, ticket };
  }

  // RLUSD offline payment: accepted only when the receiver has cached an RLUSD trust line on this network.
  const rlusd = v.safeParse(rlusdField, tx.Amount);

  if (
    rlusd.success &&
    allowedRlusdIssuer &&
    rlusd.output.currency === RLUSD_CURRENCY &&
    rlusd.output.issuer === allowedRlusdIssuer
  ) {
    const micro = toMicro(rlusd.output.value);

    if (micro === null || micro <= 0n) {
      return reject('unsupported_asset');
    }

    if (micro > OFFLINE_MAX_RLUSD_MICRO) {
      return reject('over_limit');
    }

    if (duplicate) {
      return reject('duplicate');
    }

    return {
      asset: { kind: 'rlusd', value: rlusd.output.value },
      drops: 0n,
      from: tx.Account,
      hash,
      kind: 'payment',
      ok: true,
      ticket,
    };
  }

  // MPT voucher offline payment: accepted only for issuance IDs the receiver has already authorized on the ledger.
  const mpt = v.safeParse(mptField, tx.Amount);

  if (mpt.success && allowedMpts) {
    const issuanceId = mpt.output.mpt_issuance_id.toUpperCase();
    const allowed = new Set([...allowedMpts].map((item) => item.toUpperCase()));

    if (allowed.has(issuanceId)) {
      const units = BigInt(mpt.output.value);

      if (units > OFFLINE_MAX_MPT) {
        return reject('over_limit');
      }

      if (duplicate) {
        return reject('duplicate');
      }

      return {
        asset: { issuanceId, kind: 'mpt', value: mpt.output.value },
        drops: 0n,
        from: tx.Account,
        hash,
        kind: 'payment',
        ok: true,
        ticket,
      };
    }
  }

  return reject('unsupported_asset');
};

const offlineAssetSchema = v.variant('kind', [
  v.object({ kind: v.literal('rlusd'), value: v.string() }),
  v.object({ issuanceId: v.string(), kind: v.literal('mpt'), value: v.string() }),
]);

const entryBase = {
  asset: v.optional(offlineAssetSchema),
  blob: v.string(),
  drops: dropsString,
  from: v.string(),
  hash: v.string(),
  receivedAt: v.number(),
  ticket: v.optional(v.number()),
};

export const outboxTicketKeys = (entries: ReadonlyArray<OutboxEntry>): Array<string> =>
  entries.flatMap((entry) => {
    if (entry.ticket !== undefined) {
      return [`${entry.from}:${entry.ticket}`];
    }

    try {
      const parsed = v.safeParse(v.object({ TicketSequence: v.number() }), decode(entry.blob));

      return parsed.success ? [`${entry.from}:${parsed.output.TicketSequence}`] : [];
    } catch {
      return [];
    }
  });

const outboxEntry = v.variant('status', [
  v.object({ ...entryBase, status: v.literal('queued') }),
  // `sentAt`: since when its twin has been missing from the node (see `UNSEEN_MS`).
  v.object({ ...entryBase, sentAt: v.optional(v.number()), status: v.literal('sent') }),
  // When this device saw it validated; `offlineBudget` subtracts it from a balance read before then.
  v.object({ ...entryBase, settledAt: v.optional(v.number()), status: v.literal('settled') }),
  v.object({ ...entryBase, result: v.string(), status: v.literal('bounced') }),
]);

export type OutboxEntry = v.InferOutput<typeof outboxEntry>;

// ponytail: localStorage; why, and the ceiling, in `src/lib/outbox.ts`. Payments have no Background Sync: the client
// talks to rippled over WebSocket first, which a worker cannot replay, so they flush whenever a tab is open.
const TICKETS_KEY = 'eco:tickets';
const SPENT_KEY = 'eco:tickets-spent';

// Cached online account status and authorized non-XRP assets so /pay and /receive stay accurate without signal.
const RECEIVE_ASSETS_KEY = 'eco:receive-assets';
const PAY_ASSETS_KEY = 'eco:pay-assets';

const receiveAssetsSchema = v.object({
  activated: v.nullable(v.boolean()),
  mpts: v.array(v.string()),
  rlusd: v.boolean(),
});

type ReceiveAssets = v.InferOutput<typeof receiveAssetsSchema>;

const payAssetsSchema = v.object({
  mpts: v.array(v.object({ count: v.string(), id: v.string() })),
  rlusdMicro: v.nullable(v.string()),
});

type PayAssets = v.InferOutput<typeof payAssetsSchema>;

export const receiveAssetsAtom = storedAtom<ReceiveAssets>(
  RECEIVE_ASSETS_KEY,
  receiveAssetsSchema,
  { activated: null, mpts: [], rlusd: false },
);

export const payAssetsAtom = storedAtom<PayAssets>(PAY_ASSETS_KEY, payAssetsSchema, {
  mpts: [],
  rlusdMicro: null,
});

// The larger of the base fee and the open-ledger fee last seen online (ledgerRules.refreshBaseFee), so the fee choice
// still knows it without signal.
const BASE_FEE_KEY = 'eco:base-fee';

export const baseFeeAtom = storedAtom<string | null>(BASE_FEE_KEY, v.nullable(dropsString), null);

export const saveBaseFee = (drops: bigint) => {
  localStorage.setItem(BASE_FEE_KEY, JSON.stringify(String(drops)));
  notifyStored(BASE_FEE_KEY);
};

export const saveReceiveAssets = (assets: ReceiveAssets) => {
  localStorage.setItem(RECEIVE_ASSETS_KEY, JSON.stringify(assets));
  notifyStored(RECEIVE_ASSETS_KEY);
};

export const savePayAssets = (assets: PayAssets) => {
  localStorage.setItem(PAY_ASSETS_KEY, JSON.stringify(assets));
  notifyStored(PAY_ASSETS_KEY);
};

const ticketList = v.array(v.pipe(v.number(), v.integer()));

// Spent Tickets per account. The '' entry holds numbers saved before the list was keyed by account: their account is
// unknown, so they block every account and are never pruned.
const spentStore = v.union([
  v.record(v.string(), ticketList),
  v.pipe(
    ticketList,
    v.transform((tickets) => ({ '': tickets })),
  ),
]);

const readSpent = (): Record<string, Array<number>> => readStoredJson(SPENT_KEY, spentStore, {});

const OUTBOX_KEEP_MS = 30 * 86_400_000;

// Settled and bounced entries are only history after 30 days; queued and sent ones still owe a send. A settled entry
// newer than the remembered balance stays, since `offlineBudget` still subtracts it.
const pruneOutbox = (
  entries: ReadonlyArray<OutboxEntry>,
  now: number,
  spendableAt: number,
): Array<OutboxEntry> =>
  entries.filter((entry) => {
    if (entry.status === 'queued' || entry.status === 'sent') {
      return true;
    }

    const unreflected =
      entry.status === 'settled' && spendableAt > 0 && (entry.settledAt ?? 0) >= spendableAt;

    const at =
      entry.status === 'settled' ? (entry.settledAt ?? entry.receivedAt) : entry.receivedAt;

    return unreflected || now - at < OUTBOX_KEEP_MS;
  });

// A spent Ticket missing from the ledger's list was consumed there and can never sign again. One above every listed
// Ticket stays: a lagging node may not have seen the TicketCreate that made it yet.
const keepSpent = (
  spent: ReadonlyArray<number>,
  onLedger: ReadonlyArray<number>,
): Array<number> => {
  const highest = Math.max(...onLedger);
  const listed = new Set(onLedger);

  return spent.filter((t) => listed.has(t) || t > highest);
};

const outboxList = v.array(outboxEntry);

export const readOutbox = (): Array<OutboxEntry> => readEntries(PAYMENT_OUTBOX_KEY, outboxEntry);

// Read-only view for rendering. Writers keep reading storage fresh inside the lock; `saveOutbox` repaints this.
export const outboxAtom = storedAtom<Array<OutboxEntry>>(PAYMENT_OUTBOX_KEY, outboxList, []);

const writeOutbox = (entries: ReadonlyArray<OutboxEntry>) =>
  saveOutbox(PAYMENT_OUTBOX_KEY, entries);

/** Forgets one entry on this device. A signed blob someone else already holds can still settle; only cancelling its Ticket stops that. */
export const removeFromOutbox = (hash: string): Promise<void> =>
  exclusive(PAYMENT_OUTBOX_KEY, async () => {
    writeOutbox(readOutbox().filter((entry) => entry.hash !== hash));
  });

export const addToOutbox = (entry: OutboxEntry) => {
  const entries = readOutbox();

  if (!entries.some((e) => e.hash === entry.hash)) {
    writeOutbox([...entries, entry]);
    announceQueued();
  }
};

/**
 * A payment this device just signed: queue it, then burn the Ticket it used, so the next signature takes another one.
 * Queued first, so a full storage throws here and leaves the Ticket usable. Call it inside `withTicketLock`.
 */
export const queueSigned = (entry: OutboxEntry) => {
  addToOutbox(entry);

  if (entry.ticket !== undefined) {
    markTicketSpent(entry.from, entry.ticket);
  }
};

export const cachedTickets = (): Array<number> => readStoredJson(TICKETS_KEY, ticketList, []);

export const ticketsAtom = storedAtom<Array<number>>(TICKETS_KEY, ticketList, []);

export const saveTickets = (tickets: ReadonlyArray<number>) => saveOutbox(TICKETS_KEY, tickets);

export const markTicketSpent = (account: string, ticket: number) => {
  const spent = readSpent();
  const mine = spent[account] ?? [];

  if (!mine.includes(ticket)) {
    saveOutbox(SPENT_KEY, { ...spent, [account]: [...mine, ticket] });
  }

  saveTickets(cachedTickets().filter((t) => t !== ticket));
};

const SPENDABLE_KEY = 'eco:spendable';

const spendableSnapshot = v.object({
  at: v.number(),
  drops: v.pipe(v.string(), v.regex(/^-?\d+$/)),
});

// `at` is taken before the balance request, so a payment seen validated after it may be missing from that balance.
// `at` is when the read started: an older read that answers after a newer one (a reread on /wallet after a send) must
// not put the older balance back.
export const rememberSpendable = (drops: bigint, at: number) => {
  if (rememberedSpendable().at > at) {
    return;
  }

  localStorage.setItem(SPENDABLE_KEY, JSON.stringify({ at, drops: String(drops) }));
  notifyStored(SPENDABLE_KEY);
};

/** The last balance seen online, or null before /pay has read one. */
export const spendableAtom = storedAtom(SPENDABLE_KEY, v.nullable(spendableSnapshot), null);

const rememberedSpendable = () =>
  readStoredJson(SPENDABLE_KEY, spendableSnapshot, { at: 0, drops: '0' });

// The cached Tickets and remembered balance belong to one account; another wallet on this device must not sign with
// them. The spent list and the outbox stay: their payments are already signed and still settle, and re-importing the
// same wallet must not offer those Tickets again.
export const forgetTickets = () => {
  for (const key of [TICKETS_KEY, SPENDABLE_KEY]) {
    localStorage.removeItem(key);
  }

  notifyStored(TICKETS_KEY);
  notifyStored(SPENDABLE_KEY);
};

const feeField = v.object({ Fee: dropsString });

// The Fee is in the signed blob: the payer may have picked the congestion preset.
const signedFee = (blob: string): bigint => {
  try {
    return BigInt(v.parse(feeField, decode(blob)).Fee);
  } catch {
    return BigInt(OFFLINE_FEE);
  }
};

// What the payer may still sign offline: the last spendable balance seen online, minus every payment from this
// account that balance does not reflect yet (pending, or settled after it was read). Fees count too, since each one
// burns from the balance.
export const offlineBudget = (me: string): bigint => {
  const remembered = rememberedSpendable();

  const unreflected = readOutbox()
    .filter(
      (entry) =>
        entry.from === me &&
        (entry.status === 'queued' ||
          entry.status === 'sent' ||
          (entry.status === 'settled' && (entry.settledAt ?? 0) >= remembered.at)),
    )
    .reduce((total, entry) => total + BigInt(entry.drops) + signedFee(entry.blob), 0n);

  return BigInt(remembered.drops) - unreflected;
};

// Units of one entry's asset, in the same scale as the held balance: RLUSD micro or MPT units.
const assetUnits = (asset: v.InferOutput<typeof offlineAssetSchema>): bigint => {
  if (asset.kind === 'mpt') {
    return BigInt(asset.value);
  }

  const micro = toMicro(asset.value);

  if (micro === null) {
    throw new Error(`Unreadable RLUSD amount in outbox: ${asset.value}`);
  }

  return micro;
};

// The same rule as offlineBudget for one RLUSD (micro) or MPT (units) balance: the last amount seen, minus my queued
// or sent payments of that asset. Asset balances carry no read time, so settled payments are not subtracted here.
// Can go negative when the pending payments already exceed what was seen.
export const offlineAssetBudget = (
  entries: ReadonlyArray<OutboxEntry>,
  me: string,
  asset: { kind: 'rlusd' } | { issuanceId: string; kind: 'mpt' },
  held: bigint,
): bigint => {
  const unreflected = entries.reduce((total, entry) => {
    const same =
      entry.from === me &&
      entry.asset !== undefined &&
      entry.asset.kind === asset.kind &&
      (asset.kind === 'rlusd' ||
        entry.asset.kind !== 'mpt' ||
        entry.asset.issuanceId === asset.issuanceId) &&
      (entry.status === 'queued' || entry.status === 'sent');

    return same && entry.asset ? total + assetUnits(entry.asset) : total;
  }, 0n);

  return held - unreflected;
};

/** The lock every Ticket spend and refresh runs under, across tabs. */
export const withTicketLock = <T>(run: () => Promise<T>) => exclusive(TICKETS_KEY, run);

const ticketEntry = v.object({ TicketSequence: v.optional(v.number()) });

export const readTickets = async (
  client: RpcClient,
  account: string,
  ledgerIndex: LedgerIndex = 'validated',
): Promise<Array<number>> => {
  const onLedger = v
    .parse(v.array(ticketEntry), await readObjects(client, account, 'ticket', ledgerIndex))
    .flatMap(({ TicketSequence }) => (TicketSequence === undefined ? [] : [TicketSequence]));

  // Under the lock `pages/pay.tsx` spends in, so a Ticket marked spent meanwhile is neither unmarked nor re-cached.
  return exclusive(TICKETS_KEY, async () => {
    const stored = readSpent();
    const mine = keepSpent(stored[account] ?? [], onLedger);

    const next = Object.fromEntries(
      Object.entries({ ...stored, [account]: mine }).filter(([, list]) => list.length > 0),
    );

    saveOutbox(SPENT_KEY, next);

    const spent = new Set([...mine, ...(stored[''] ?? [])]);
    const tickets = onLedger.filter((t) => !spent.has(t)).toSorted((a, b) => a - b);

    saveTickets(tickets);

    return tickets;
  });
};

/** After a send, the Tickets as of the ledger that validated it: 'validated' on a node a ledger behind lists the old ones. */
export const readTicketsAfter = (
  client: RpcClient,
  account: string,
  sent: Pick<SubmitAndWaitResult, 'tx'>,
) =>
  readTickets(
    client,
    account,
    typeof sent.tx.ledger_index === 'number' ? sent.tx.ledger_index : 'validated',
  );

const engineCode = (message: string) => /^[a-z]{3}[A-Z_]+/.exec(message)?.[0] ?? message;

type Outcome =
  | { settledAt: number; status: 'settled' }
  | { sentAt?: number; status: 'sent' }
  | { result: string; status: 'bounced' };

const finalOutcome = (result: string): Outcome =>
  result === 'tesSUCCESS'
    ? { settledAt: Date.now(), status: 'settled' }
    : { result, status: 'bounced' };

const foundTx = v.object({
  meta: v.optional(v.object({ TransactionResult: v.string() })),
  validated: v.optional(v.boolean()),
});

// Only the node saying it has no such transaction counts as "missing". Any other failure (no signal, rate limit, a
// node that answers with an error) says nothing about the ledger, so the entry keeps its state and is asked again:
// calling a settled payment bounced would invite paying twice.
// ponytail: rippled's `searched_all` is not passed through by xrp-dev, so a node with short history also reads as
// missing; the twin this looks for was sent minutes ago, inside any node's history.
const lookUp = async (
  client: RpcClient,
  hash: string,
): Promise<Outcome | 'missing' | 'unknown'> => {
  try {
    const found = v.parse(foundTx, await client.request('tx', { transaction: hash }));

    // In a ledger that is not validated yet (the payer's own submit, seconds earlier): it may still settle, so a
    // later flush looks again instead of calling it bounced.
    return found.validated === true && found.meta
      ? finalOutcome(found.meta.TransactionResult)
      : { status: 'sent' };
  } catch (error) {
    return isTxNotFound(error) ? 'missing' : 'unknown';
  }
};

// A Ticket or sequence that is already gone: the same blob may be what used it.
const TICKET_TAKEN = new Set(['tefNO_TICKET', 'tefPAST_SEQ']);

// How long a refused blob whose twin is not found yet keeps waiting before it is called bounced.
const UNSEEN_MS = 2 * 60_000;

const submit = async (
  client: RpcClient,
  blob: string,
): Promise<Outcome | { result: string; status: 'unseen' } | 'offline' | 'retry'> => {
  try {
    const outcome = finalOutcome((await submitAndWait(client, blob)).transaction_result);
    announceSent();

    return outcome;
  } catch (error) {
    if (!(error instanceof ClientError)) {
      return 'offline';
    }

    // `tel` is a transient refusal by this node (fee spike, full queue), not the ledger: skip this entry and keep flushing others.
    if (error.reason === 'rejected' && engineCode(error.message).startsWith('tel')) {
      return 'retry';
    }

    if (error.reason === 'rejected') {
      // The payer may already have submitted this exact blob, consuming the Ticket (tefNO_TICKET). xrp-dev looked for it
      // over 5 validated ledgers before refusing; one more look tells "in a ledger, not validated yet" from "missing".
      const found = await lookUp(client, hashTransaction(blob));

      if (found === 'unknown') {
        return 'retry';
      }

      if (found !== 'missing') {
        return found;
      }

      const result = engineCode(error.message);

      // Both devices regain signal at once: this node may not have the other's copy indexed yet. Wait before judging.
      return TICKET_TAKEN.has(result)
        ? { result, status: 'unseen' }
        : { result, status: 'bounced' };
    }

    return error.reason === 'timeout' || error.reason === 'expired'
      ? { status: 'sent' }
      : 'offline';
  }
};

const flush = async (client: RpcClient) => {
  const kept = pruneOutbox(readOutbox(), Date.now(), rememberedSpendable().at);

  if (kept.length !== readOutbox().length) {
    writeOutbox(kept);
  }

  for (const entry of kept) {
    if (entry.status !== 'queued' && entry.status !== 'sent') {
      continue;
    }

    const known = entry.status === 'sent' ? await lookUp(client, entry.hash) : 'missing';

    if (known === 'unknown') {
      continue;
    }

    const outcome = known === 'missing' ? await submit(client, entry.blob) : known;

    if (outcome === 'offline') {
      return;
    }

    if (outcome === 'retry') {
      continue;
    }

    let settled: Outcome;

    if (outcome.status === 'unseen') {
      const since = entry.status === 'sent' ? (entry.sentAt ?? Date.now()) : Date.now();

      settled =
        Date.now() - since > UNSEEN_MS
          ? { result: outcome.result, status: 'bounced' }
          : { sentAt: since, status: 'sent' };
    } else {
      settled = outcome;
    }

    const { asset, blob, drops: amount, from, hash, receivedAt, ticket } = entry;

    const next: OutboxEntry = {
      blob,
      drops: amount,
      from,
      hash,
      receivedAt,
      ...settled,
    };

    if (asset !== undefined) {
      next.asset = asset;
    }

    if (ticket !== undefined) {
      next.ticket = ticket;
    }

    writeOutbox(readOutbox().map((e) => (e.hash === hash ? next : e)));
  }
};

export const flushOutbox = (client: RpcClient): Promise<void> =>
  exclusive(PAYMENT_OUTBOX_KEY, () => flush(client));
