import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { readObjects } from '../xrpl/account.ts';
import { CREDENTIALS, credentialCreateTx } from '../xrpl/credential.ts';
import { hexUtf8, utf8, utf8FromHex } from '../xrpl/hex.ts';
import { accountTxPage, dateOf, toFlows, type AccountTxEntry, type Flow } from '../xrpl/ledger.ts';
import { byHash, cranesOf, giftsSince } from './stats.ts';

/** 満願: the box's thousandth crane. */
export const KIGAN_COUNT = 1000;

// Boxes made before the record became a Credential wrote it as a memo on an AccountSet; those are still read.
const MEMO_TYPE_KIGAN = hexUtf8('xrp.eco/kigan');

export type KiganRecord = { date: number | null; hash: string; ledger: number };

type Expect = { account: string; campaign: string };

const kiganData = v.strictObject({
  campaign: v.string(),
  count: v.pipe(v.number(), v.integer(), v.minValue(1)),
  cranes: v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/)),
  lastGift: v.string(),
  v: v.literal(1),
});

const settled = v.object({
  meta: v.object({ TransactionResult: v.literal('tesSUCCESS') }),
  validated: v.literal(true),
});

/** Gifts in the order they were folded: by ledger, then by hash inside one ledger. The server index does not keep the
 * transaction's place inside its ledger, so the hash breaks ties and every reader gets the same order. */
const craneOrder = (gifts: ReadonlyArray<Flow>) =>
  cranesOf(gifts)
    .filter((gift) => gift.ledger !== undefined)
    .toSorted((a, b) => a.ledger! - b.ledger! || byHash(a.hash, b.hash));

const cranesDigest = (hashes: ReadonlyArray<string>) =>
  bytesToHex(sha256(utf8(hashes.map((hash) => hash.toUpperCase()).join('\n'))));

/** The box writes its own 満願 on the ledger: an ECO_KIGAN Credential it issues to itself (accepted on creation, no
 * reserve for anyone else). The URI is short (the ledger allows 256 bytes): the digest of the first KIGAN_COUNT gifts,
 * then the last of them. It moves no money, so toFlows and the index never count it. */
export const kiganTx = ({ account, cranes }: Expect & { cranes: ReadonlyArray<Flow> }): TxJson => {
  const folded = craneOrder(cranes).slice(0, KIGAN_COUNT);

  if (folded.length < KIGAN_COUNT) {
    throw new Error(`Only ${folded.length} of ${KIGAN_COUNT} cranes are on the ledger yet.`);
  }

  return credentialCreateTx({
    issuer: account,
    kind: 'KIGAN',
    link: `xrp.eco/kigan/v1/${cranesDigest(folded.map((gift) => gift.hash))}/${folded.at(-1)!.hash}`,
    subject: account,
  });
};

const memoData = (entry: AccountTxEntry) => {
  const memos = (entry.tx_json ?? entry.tx)?.Memos;

  const hex = memos?.find((m) => m.Memo?.MemoType?.toUpperCase() === MEMO_TYPE_KIGAN)?.Memo
    ?.MemoData;

  if (hex === undefined) {
    return null;
  }

  const text = utf8FromHex(hex);

  if (text === null) {
    return null;
  }

  try {
    const data = v.safeParse(kiganData, JSON.parse(text));

    return data.success ? data.output : null;
  } catch {
    return null;
  }
};

const KIGAN_URI = /^xrp\.eco\/kigan\/v1\/([0-9A-F]{64})\/([0-9A-F]{64})$/i;

type Claim = { cranes: string; lastGift: string };

/** What an entry says the thousand cranes are: a CredentialCreate the box sent to itself, or (older boxes) the
 * AccountSet memo. The signer must be the box either way: the ledger only validates what the account signed. */
const claimOf = (entry: AccountTxEntry, { account, campaign }: Expect): Claim | null => {
  const tx = entry.tx_json ?? entry.tx;

  if (tx?.Account !== account) {
    return null;
  }

  if (tx.TransactionType === 'CredentialCreate') {
    const uri = tx.URI === undefined ? null : utf8FromHex(tx.URI);
    const match = uri === null ? null : KIGAN_URI.exec(uri);

    return match && tx.Subject === account && tx.CredentialType?.toUpperCase() === CREDENTIALS.KIGAN
      ? { cranes: match[1].toUpperCase(), lastGift: match[2] }
      : null;
  }

  if (tx.TransactionType === 'AccountSet') {
    const data = memoData(entry);

    return data?.campaign === campaign && data.count === KIGAN_COUNT ? data : null;
  }

  return null;
};

/** Anyone can run this: the record is valid when the box account itself sent it after the gifts it names, and the
 * digest matches the first KIGAN_COUNT gifts the ledger shows. */
export const checkKigan = (
  entry: AccountTxEntry,
  gifts: ReadonlyArray<Flow>,
  expect: Expect,
): KiganRecord | null => {
  const tx = entry.tx_json ?? entry.tx;
  const hash = entry.hash ?? tx?.hash;
  const ledger = entry.ledger_index ?? tx?.ledger_index;
  const claim = claimOf(entry, expect);
  const closedAt = entry.close_time_iso;

  if (
    !tx ||
    hash === undefined ||
    ledger === undefined ||
    claim === null ||
    !v.is(settled, entry)
  ) {
    return null;
  }

  // Only gifts that closed before the record can be in it.
  const folded = craneOrder(gifts)
    .filter((gift) => gift.ledger! < ledger)
    .slice(0, KIGAN_COUNT);

  if (
    folded.length < KIGAN_COUNT ||
    folded.at(-1)!.hash.toUpperCase() !== claim.lastGift.toUpperCase() ||
    cranesDigest(folded.map((gift) => gift.hash)) !== claim.cranes
  ) {
    return null;
  }

  return { date: dateOf(closedAt, tx.date), hash, ledger };
};

/** The first valid record in ledger order; later ones (a second press, a replay) never count. */
export const findKigan = (
  entries: ReadonlyArray<AccountTxEntry>,
  expect: Expect & { openedAt: number },
): KiganRecord | null => {
  const gifts = giftsSince(toFlows(expect.account, entries), expect.openedAt);

  return (
    entries
      .flatMap((entry) => {
        const record = checkKigan(entry, gifts, expect);

        return record ? [record] : [];
      })
      .toSorted((a, b) => a.ledger - b.ledger || byHash(a.hash, b.hash))[0] ?? null
  );
};

// ponytail: 20 pages (4000 transactions) from the oldest. Past that the history cannot show the record, so the box's
// live ECO_KIGAN credential is read instead (below); the gifts it names must still be in the pages read.
const KIGAN_PAGES = 20;

const liveCredential = v.object({
  CredentialType: v.string(),
  Issuer: v.string(),
  PreviousTxnID: v.string(),
  PreviousTxnLgrSeq: v.number(),
  Subject: v.string(),
  URI: v.optional(v.string()),
});

/** The box's credentials (account_objects type=credential), each shaped like the CredentialCreate that made it, so
 * checkKigan verifies it the same way. It has no close time, so the record's date stays unknown. */
const liveCredentialEntries = async (
  client: RpcClient,
  account: string,
): Promise<Array<AccountTxEntry>> =>
  (await readObjects(client, account, 'credential')).flatMap((object) => {
    const parsed = v.safeParse(liveCredential, object);

    return parsed.success
      ? [
          {
            hash: parsed.output.PreviousTxnID,
            ledger_index: parsed.output.PreviousTxnLgrSeq,
            meta: { TransactionResult: 'tesSUCCESS' },
            tx_json: {
              Account: parsed.output.Issuer,
              CredentialType: parsed.output.CredentialType,
              Subject: parsed.output.Subject,
              TransactionType: 'CredentialCreate',
              URI: parsed.output.URI,
            },
            validated: true,
          },
        ]
      : [];
  });

/** Reads the box's history oldest first until a valid record turns up. `cranes` are the gifts read so far, in order:
 * the box owner signs the record from them. */
export const readKigan = async (
  client: RpcClient,
  expect: Expect & { openedAt: number },
): Promise<{ cranes: Array<Flow>; record: KiganRecord | null }> => {
  const entries: Array<AccountTxEntry> = [];

  const cranesRead = () =>
    craneOrder(giftsSince(toFlows(expect.account, entries), expect.openedAt));

  let marker: unknown;

  for (let page = 0; page < KIGAN_PAGES; page++) {
    const result = v.parse(
      accountTxPage,
      await client.request('account_tx', {
        account: expect.account,
        forward: true,
        limit: 200,
        marker,
      }),
    );

    entries.push(...result.transactions);
    marker = result.marker;

    const record = result.transactions.some((entry) => claimOf(entry, expect) !== null)
      ? findKigan(entries, expect)
      : null;

    if (record || marker === undefined) {
      return { cranes: cranesRead(), record };
    }
  }

  // A busy box: the record may sit past the pages read, but the live credential still names it.
  const gifts = giftsSince(toFlows(expect.account, entries), expect.openedAt);
  const live = await liveCredentialEntries(client, expect.account);

  return {
    cranes: cranesRead(),
    record: live.map((entry) => checkKigan(entry, gifts, expect)).find(Boolean) ?? null,
  };
};
