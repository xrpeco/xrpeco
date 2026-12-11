import * as v from 'valibot';
import { encode, type TxJson } from 'xrp-dev/codec';
import { hexUtf8, utf8FromHex } from './hex.ts';

// What every transaction xrpeco puts on the ledger means is spelled out in docs/transactions.md. Memo types are
// written here only, so no other file builds or matches an `xrp.eco/<kind>/v1` string itself.

/**
 * "ECO": lets anyone count and filter xrpeco's transactions from the ledger alone. Self-declared: any sender can set
 * it, so it labels, and nothing trusts it.
 */
export const XRPECO_SOURCE_TAG = 0x45_43_4f;

/**
 * A gift's DestinationTag: what the donor means the money for (the field's "reason for the payment"). It records the
 * wish; the ledger does not hold the box to it. A gift without one counts as general.
 */
export const GIFT_PURPOSE = { general: 1, gienkin: 2, shienkin: 3, sonae: 4 } as const;

export type GiftPurpose = keyof typeof GIFT_PURPOSE;

// SAFETY: Object.entries of GIFT_PURPOSE yields exactly its keys, which are GiftPurpose.
const PURPOSE_BY_TAG: ReadonlyMap<number, GiftPurpose> = new Map(
  (Object.entries(GIFT_PURPOSE) as Array<[GiftPurpose, number]>).map(([name, tag]) => [tag, name]),
);

/** The purpose xrpeco gives that DestinationTag; null for a tag it does not define. */
export const purposeNamed = (tag: number): GiftPurpose | null => PURPOSE_BY_TAG.get(tag) ?? null;

/** A gift without a DestinationTag, or with one xrpeco does not define, counts as general. */
export const purposeOf = (tag: number | undefined): GiftPurpose =>
  (tag === undefined ? null : purposeNamed(tag)) ?? 'general';

// The xrp.eco/gift/v1 memo (docs/transactions.md): the box, and the donor's own message if any.
export const giftMemo = v.object({ box: v.optional(v.string()), message: v.optional(v.string()) });

type MemoKind =
  | 'bonus'
  | 'control'
  | 'gift'
  | 'match'
  | 'payout'
  | 'release'
  | 'relief'
  | 'return'
  | 'sonae'
  | 'void'
  | 'voucher-fund';

export type Memo = { Memo: { MemoData: string; MemoFormat: string; MemoType: string } };

type MemoValue =
  | boolean
  | null
  | number
  | string
  | ReadonlyArray<MemoValue>
  | { readonly [key: string]: MemoValue };

const MEMO_MAX_BYTES = 1024;

const JSON_FORMAT = hexUtf8('application/json');

const memoType = (kind: MemoKind) => hexUtf8(`xrp.eco/${kind}/v1`);

/** The one memo a transaction carries: short JSON, no personal data (hash it first, as relief does with govHash). */
export const memo = (kind: MemoKind, data: { readonly [key: string]: MemoValue }): Memo => {
  const item = {
    Memo: {
      MemoData: hexUtf8(JSON.stringify(data)),
      MemoFormat: JSON_FORMAT,
      MemoType: memoType(kind),
    },
  };

  // rippled (STTx.cpp isMemoOkay) counts the serialized Memos array: field IDs, length prefixes and object markers
  // too. `encode` adds the Memos field ID and the array end marker, which rippled does not count.
  const bytes = encode({ Memos: [item] }).length / 2 - 2;

  if (bytes > MEMO_MAX_BYTES) {
    throw new Error(
      `The ${kind} memo is ${bytes} bytes; the ledger copy is kept at ${MEMO_MAX_BYTES} or less. Put the long part on IPFS or /tx and memo its hash.`,
    );
  }

  return item;
};

const memoList = v.object({
  Memos: v.array(
    v.object({
      Memo: v.object({ MemoData: v.optional(v.string()), MemoType: v.optional(v.string()) }),
    }),
  ),
});

/** The memo of that kind as text, from a built transaction or an account_tx entry's tx_json; null when absent. */
export const memoText = (tx: TxJson, kind: MemoKind): string | null => {
  const parsed = v.safeParse(memoList, tx);
  const type = memoType(kind);

  const data = parsed.success
    ? parsed.output.Memos.find((item) => item.Memo.MemoType?.toUpperCase() === type)?.Memo.MemoData
    : undefined;

  return data === undefined ? null : utf8FromHex(data);
};

/** The memo of that kind parsed by `schema`; null when absent, not JSON, or not that shape. */
export const readMemo = <TSchema extends v.GenericSchema>(
  tx: TxJson,
  kind: MemoKind,
  schema: TSchema,
): v.InferOutput<TSchema> | null => {
  const text = memoText(tx, kind);

  if (text === null) {
    return null;
  }

  try {
    const parsed = v.safeParse(schema, JSON.parse(text));

    return parsed.success ? parsed.output : null;
  } catch {
    return null;
  }
};

/** Every signing path passes through this, so no xrpeco transaction leaves without its SourceTag. */
export const withMeaning = (tx: TxJson): TxJson => ({ ...tx, SourceTag: XRPECO_SOURCE_TAG });
