import * as v from 'valibot';
import type { JsonValue } from 'xrp-dev/x402';
import { type EscrowMove, formatEscrowAmount, RLUSD_CURRENCY } from '../xrpl/escrow.ts';
import { utf8FromHex } from '../xrpl/hex.ts';
import { type GiftPurpose, purposeNamed, purposeOf, XRPECO_SOURCE_TAG } from '../xrpl/meaning.ts';
import { formatXrp } from '../xrpl/network.ts';
import { formatMicro } from '../xrpl/rlusd.ts';
import { dropsString } from '../xrpl/schemas.ts';
import { jsonValue } from './schema.ts';

// The fields of a ledger transaction that carry its meaning (docs/transactions.md).
export const explainFields = {
  Amount: v.optional(
    v.union([
      dropsString,
      v.looseObject({
        currency: v.optional(v.string()),
        mpt_issuance_id: v.optional(v.string()),
        value: v.optional(v.string()),
      }),
    ]),
  ),
  CredentialType: v.optional(v.string()),
  DestinationTag: v.optional(v.number()),
  Memos: v.optional(
    v.array(
      v.object({
        Memo: v.optional(
          v.partial(
            v.object({ MemoData: v.string(), MemoFormat: v.string(), MemoType: v.string() }),
          ),
        ),
      }),
    ),
  ),
  // CredentialAccept and CredentialDelete name the issuer here; a CredentialCreate's issuer is its Account.
  Issuer: v.optional(v.string()),
  Owner: v.optional(v.string()),
  SourceTag: v.optional(v.number()),
};

const explainable = v.object({
  Account: v.string(),
  Destination: v.optional(v.string()),
  TransactionType: v.string(),
  ...explainFields,
});

type Explainable = v.InferOutput<typeof explainable>;

/** A bare 64-hex hash, or any text that holds one (a /tx/<hash> link, an explorer URL). */
export const txHashFrom = (text: string): string | null =>
  /[0-9a-f]{64}/i.exec(text)?.[0]?.toUpperCase() ?? null;

// docs/transactions.md "取引ごとの意味".
const MEMO_MEANING = new Map([
  ['bonus', 'An early-pledge bonus: a sponsor’s Check to an early 備え pledger, who cashes it.'],
  [
    'control',
    'A refund, a demo refill or funding, or a credential revocation; `action` says which.',
  ],
  ['gift', 'A gift to a donation box.'],
  ['kigan', '満願: the box recorded that its thousandth gift arrived (the older AccountSet form).'],
  ['match', 'A matching donation: a sponsor’s escrow was released because of a gift.'],
  ['msg', 'A gift with a note (the older xrp.eco/msg form).'],
  ['payout', 'A voucher paid back to a shop by the voucher program; `voucher` names the voucher.'],
  ['redeem', 'A voucher paid back to a shop (the older xrp.eco/redeem form).'],
  ['release', 'A relief grant was received: its escrow was released to the household.'],
  ['relief', 'A relief grant locked in escrow for a household, released when its conditions hold.'],
  ['return', 'A relief grant went back to its donor after its deadline.'],
  [
    'sonae',
    'A 備え募金 pledge: money in escrow that a strong quake releases, or that returns to the donor.',
  ],
  ['void', 'An unused offline-payment Ticket was used up, which gives its reserve back.'],
  [
    'voucher-fund',
    'A donation box moved money to a voucher program account to issue vouchers. It is not a payout.',
  ],
]);

// Read, never written (docs/transactions.md "読むだけの形").
const LEGACY = new Set(['kigan', 'msg', 'redeem']);

const TYPE_MEANING = new Map([
  ['AccountSet', 'An account setting (not a record of anything else).'],
  ['Batch', 'Several transactions bundled; its flags say whether all must succeed.'],
  ['CheckCancel', 'A Check nobody cashed in time was removed by its sender.'],
  ['CheckCash', 'A Check was cashed by the account it was written to.'],
  ['CheckCreate', 'A Check (money the receiver collects later) was written.'],
  ['Clawback', 'An issuer took tokens back.'],
  ['CredentialAccept', 'A credential was accepted by its holder.'],
  ['CredentialCreate', 'A credential (a certificate on the ledger) was issued.'],
  ['CredentialDelete', 'A credential was revoked or removed.'],
  ['DelegateSet', 'An account let another account send certain transactions for it.'],
  ['DepositPreauth', 'An account allowed certain senders or credential holders to pay it.'],
  [
    'DIDSet',
    'An account set its DID document (a box naming its page, or an issuer naming its key); it does not say who runs the account.',
  ],
  ['EscrowCancel', 'An escrow went back to its owner.'],
  ['EscrowCreate', 'Money was locked in an escrow.'],
  ['EscrowFinish', 'An escrow was released to its destination.'],
  ['MPTokenAuthorize', 'An account got ready to hold a regional voucher.'],
  ['MPTokenIssuanceCreate', 'A regional voucher was created.'],
  ['MPTokenIssuanceSet', 'A regional voucher was locked, for example after it expired.'],
  ['NFTokenMint', 'An NFT (such as a 判子帳 donation stamp book) was created.'],
  ['NFTokenModify', 'An NFT (such as a 判子帳 donation stamp book) was changed.'],
  ['Payment', 'A payment.'],
  [
    'PaymentChannelClaim',
    'Money was collected from a prepaid payment channel, or the channel was closed.',
  ],
  ['PaymentChannelCreate', 'A prepaid payment channel to one receiver was opened.'],
  ['SignerListSet', 'An account set the signers who must approve its transactions together.'],
  ['TicketCreate', 'Ticket numbers were reserved, e.g. for offline payments.'],
  ['TrustSet', 'An account got ready to hold a token such as RLUSD.'],
]);

const PURPOSE_MEANING = {
  general: 'general use',
  gienkin: '義援金 (all of it goes to survivors)',
  shienkin: '支援金 (the organizer’s relief work)',
  sonae: '備え (before a disaster)',
} as const satisfies Record<GiftPurpose, string>;

const MEMO_TYPE = /^xrp\.eco\/([a-z0-9-]+)(?:\/v(\d+))?$/;

// Memo text is written by whoever sent the transaction, so it is quoted data and kept short.
const TEXT_MAX = 160;
const ITEMS_MAX = 20;

const clip = (value: JsonValue): JsonValue => {
  if (v.is(v.string(), value)) {
    return value.slice(0, TEXT_MAX);
  }

  if (Array.isArray(value)) {
    return value.slice(0, ITEMS_MAX).map(clip);
  }

  return v.is(v.record(v.string(), jsonValue), value)
    ? Object.fromEntries(
        Object.entries(value)
          .slice(0, ITEMS_MAX)
          .map(([key, item]) => [key.slice(0, 40), clip(item)]),
      )
    : value;
};

const memoData = (kind: string, hex: string): JsonValue => {
  // The legacy redeem memo holds the voucher's transaction hash itself, not text.
  if (kind === 'redeem') {
    return hex.toUpperCase().slice(0, 64);
  }

  const text = utf8FromHex(hex);

  if (text === null) {
    return null;
  }

  try {
    return clip(v.parse(jsonValue, JSON.parse(text)));
  } catch {
    return text.slice(0, TEXT_MAX);
  }
};

const readMemos = (memos: Explainable['Memos']) =>
  (memos ?? []).flatMap((item) => {
    const type = item.Memo?.MemoType === undefined ? null : utf8FromHex(item.Memo.MemoType);
    const found = type === null ? null : MEMO_TYPE.exec(type);

    if (!found) {
      return [];
    }

    const kind = found[1];
    const hex = item.Memo?.MemoData;

    return [
      {
        data: hex === undefined ? null : memoData(kind, hex),
        kind,
        version: found[2] === undefined ? null : Number(found[2]),
      },
    ];
  });

const amountText = (amount: Explainable['Amount']): string | null =>
  amount === undefined
    ? null
    : v.is(v.string(), amount)
      ? `${formatXrp(BigInt(amount))} XRP`
      : amount.value === undefined
        ? null
        : `${amount.value} ${amount.currency ?? 'MPT'}`;

// ECO_<KIND>, or a per-event ECO_RISAI_<event> such as ECO_RISAI_JMA-2026-TOKYO-BAY-M71.
const credentialName = (hex: string | undefined) => {
  const name = hex === undefined ? null : utf8FromHex(hex);

  return name !== null && /^ECO_[A-Z]+(?:_[A-Z0-9-]+)?$/.test(name) ? name : null;
};

/**
 * What a transaction is, in the terms of docs/transactions.md: its kind, who and how much, the memo that gives the
 * grounds, and whether it carries xrpeco's SourceTag. `delivered` is what the ledger says arrived (it can be less
 * than Amount). `escrow` is the Escrow node an Escrow* transaction's meta created or deleted (escrowMove): a finish or
 * cancel names no Amount or Destination itself. Pure: the caller adds the donation boxes the addresses belong to.
 */
export const explainTx = (
  tx: Explainable,
  delivered?: string,
  rlusdMicro?: bigint,
  escrow?: EscrowMove | null,
) => {
  const memos = readMemos(tx.Memos);
  const [first] = memos;
  const credential = credentialName(tx.CredentialType);

  const purpose =
    tx.TransactionType === 'Payment' &&
    (first?.kind === 'gift' ||
      first?.kind === 'msg' ||
      (tx.DestinationTag !== undefined && purposeNamed(tx.DestinationTag) !== null))
      ? purposeOf(tx.DestinationTag)
      : null;

  // An IOU payment in RLUSD: what arrived is the receiver's trust line change (`rlusdMicro`), not the Amount named.
  const rlusd =
    tx.TransactionType === 'Payment' &&
    !v.is(v.string(), tx.Amount) &&
    tx.Amount?.currency === RLUSD_CURRENCY;

  const what = rlusd
    ? first?.kind === 'gift' || purpose !== null
      ? 'A gift in RLUSD (a dollar stablecoin, not XRP) to a donation box.'
      : 'A payment in RLUSD (a dollar stablecoin, not XRP).'
    : first?.kind === 'match' && tx.TransactionType === 'EscrowCreate'
      ? 'A sponsor locked money in escrow to match gifts to a donation box; each matched gift releases one piece.'
      : first
        ? (MEMO_MEANING.get(first.kind) ??
          `A transaction with an xrp.eco/${first.kind} memo (unknown kind).`)
        : (TYPE_MEANING.get(tx.TransactionType) ?? `A ${tx.TransactionType} transaction.`);

  const paid = delivered ?? tx.Amount;

  const amount = escrow
    ? formatEscrowAmount(escrow.amount, formatXrp)
    : rlusd
      ? rlusdMicro === undefined
        ? null
        : `${formatMicro(rlusdMicro)} RLUSD`
      : amountText(paid);

  const named = escrow?.amount ?? tx.Amount;

  return {
    amount,
    currency:
      rlusd || (!v.is(v.string(), named) && named?.currency === RLUSD_CURRENCY)
        ? ('RLUSD' as const)
        : v.is(v.string(), named)
          ? ('XRP' as const)
          : null,
    basis: memos,
    credential,
    from: tx.Account,
    kind: first?.kind ?? null,
    legacy: first !== undefined && LEGACY.has(first.kind),
    owner: escrow?.owner ?? tx.Owner ?? null,
    purpose: purpose === null ? null : PURPOSE_MEANING[purpose],
    to: escrow?.to ?? tx.Destination ?? null,
    type: tx.TransactionType,
    what: credential ? `${what} (${credential})` : what,
    xrpEcoSourceTag: tx.SourceTag === XRPECO_SOURCE_TAG,
  };
};
