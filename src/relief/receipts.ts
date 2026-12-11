import * as v from 'valibot';
import type { RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from '../demo/scenario.ts';
import { accountNftsResponse, encodeUri, TF_MUTABLE } from '../xrpl/hankoNft.ts';
import { utf8FromHex } from '../xrpl/hex.ts';
import { type AccountTxEntry, readAccountTx } from '../xrpl/ledger.ts';
import { RIPPLE_EPOCH } from '../xrpl/rippleTime.ts';
import { isSequenceContention, signAndSubmitAll } from '../xrpl/send.ts';
import { withRole } from './ledger.ts';
import { ESCROW_SLOT, reserveResident } from './reservation.ts';
import type { DonorLayer } from './types.ts';

// A living receipt per relief grant (XLS-46 DynamicNFT). The donor fund that locked the escrow mints one NFT for it,
// keeps it, and rewrites its URI once the escrow is claimed or returned: the fund's own public record of where each
// grant went. Nothing else holds it: an NFT reaches another account only through an offer that account accepts, and
// offers nobody accepted held the fund's reserve with no way back. The escrow moves the money; the
// receipt only records it, from a cron step apart from every escrow transaction.

/** ASCII "RCP". The hanko stamps use "HNK" (src/xrpl/hankoNft.ts). */
export const RECEIPT_TAXON = 0x52_43_50;

/** Receipts start with the grants made from 2026-12-09 00:00 JST on; older grants stay on the ledger as escrows alone. */
const RECEIPTS_SINCE_UNIX = Date.UTC(2026, 11, 8, 15) / 1000;

/** Mints or rewrites a cron run may send, retries included: each costs about a dozen of the Worker's 50 subrequests. */
export const RECEIPT_SENDS = 2;

const RECEIPT_STATES = ['locked', 'claimed', 'returned'] as const;

export type ReceiptState = (typeof RECEIPT_STATES)[number];

type Settled = { at: number; hash: string; state: Exclude<ReceiptState, 'locked'> };

// 64 + 64 hex and the words stay under the 256-byte URI cap (xrpl.org NFTokenMint, NFTokenModify).
const RECEIPT_URI = /^xrpeco:relief:(locked|claimed|returned):([0-9A-F]{64})(?::([0-9A-F]{64}))?$/;

/** The escrow's EscrowCreate hash, its state and, once settled, the EscrowFinish or EscrowCancel hash. */
export const receiptUri = (escrow: string, settled: Settled | undefined) =>
  settled
    ? `xrpeco:relief:${settled.state}:${escrow}:${settled.hash}`
    : `xrpeco:relief:locked:${escrow}`;

const parseReceiptUri = (hex: string | undefined) => {
  const [uri, word, escrow, settleHash] = RECEIPT_URI.exec((hex && utf8FromHex(hex)) ?? '') ?? [];
  const state = RECEIPT_STATES.find((item) => item === word);

  return uri && state && escrow && (state === 'locked') === (settleHash === undefined)
    ? { escrow, settleHash: settleHash ?? null, state, uri }
    : null;
};

export type Receipt = NonNullable<ReturnType<typeof parseReceiptUri>> & { tokenId: string };

// 4,000 receipts a fund, read on the ledger of the first page (a marker belongs to its ledger).
const NFT_PAGES = 10;

const readReceipts = async (client: RpcClient, fund: string) => {
  const receipts: Array<Receipt> = [];
  let ledger: number | 'validated' = 'validated';
  let marker: unknown;

  for (let page = 0; page < NFT_PAGES; page++) {
    const response: v.InferOutput<typeof accountNftsResponse> = v.parse(
      accountNftsResponse,
      // react-doctor-disable-next-line react-doctor/async-await-in-loop
      await client.request('account_nfts', {
        account: fund,
        ledger_index: ledger,
        limit: 400,
        marker,
      }),
    );

    for (const nft of response.account_nfts) {
      const parsed =
        nft.NFTokenTaxon === RECEIPT_TAXON && nft.Issuer === fund ? parseReceiptUri(nft.URI) : null;

      if (parsed) {
        receipts.push({ ...parsed, tokenId: nft.NFTokenID });
      }
    }

    ledger = response.ledger_index ?? ledger;
    marker = response.marker;

    if (!marker) {
      break;
    }
  }

  return { ledger, receipts };
};

const createdEscrow = v.object({
  CreatedNode: v.object({
    LedgerEntryType: v.literal('Escrow'),
    NewFields: v.object({ Account: v.string(), Destination: v.string() }),
  }),
});

// An escrow is never modified after EscrowCreate, so the PreviousTxnID it is deleted with is its create.
const deletedEscrow = v.object({
  DeletedNode: v.object({
    FinalFields: v.object({ Account: v.string(), PreviousTxnID: v.string() }),
    LedgerEntryType: v.literal('Escrow'),
  }),
});

const settledBy = (type: string): Settled['state'] | null =>
  type === 'EscrowFinish' ? 'claimed' : type === 'EscrowCancel' ? 'returned' : null;

const HOUSEHOLDS = new Set(MOCK_HOUSEHOLDS.map((household) => household.wallet));

export type ReceiptWrite = {
  at: number;
  hash: string;
  type: 'NFTokenMint' | 'NFTokenModify';
  uri: string;
};

/** What one page of the fund's history says: its grants, how each ended, and the receipt writes it sent. */
const historyFacts = (fund: string, entries: ReadonlyArray<AccountTxEntry>) => {
  const grants = new Map<string, number>();
  const settled = new Map<string, Settled>();
  const writes = new Map<string, Array<ReceiptWrite>>();

  for (const entry of entries) {
    const tx = entry.tx_json ?? entry.tx;
    const hash = entry.hash ?? tx?.hash;
    const meta = typeof entry.meta === 'object' ? entry.meta : undefined;

    if (
      !tx?.TransactionType ||
      !hash ||
      !entry.validated ||
      meta?.TransactionResult !== 'tesSUCCESS'
    ) {
      continue;
    }

    const at = (tx.date ?? 0) + RIPPLE_EPOCH;
    const written = tx.Account === fund ? parseReceiptUri(tx.URI) : null;

    if (
      written &&
      (tx.TransactionType === 'NFTokenMint' || tx.TransactionType === 'NFTokenModify')
    ) {
      writes.set(written.escrow, [
        ...(writes.get(written.escrow) ?? []),
        { at, hash, type: tx.TransactionType, uri: written.uri },
      ]);
    }

    for (const node of meta.AffectedNodes ?? []) {
      const created = v.safeParse(createdEscrow, node);
      const deleted = v.safeParse(deletedEscrow, node);
      const state = settledBy(tx.TransactionType);

      if (
        created.success &&
        tx.TransactionType === 'EscrowCreate' &&
        created.output.CreatedNode.NewFields.Account === fund &&
        HOUSEHOLDS.has(created.output.CreatedNode.NewFields.Destination)
      ) {
        grants.set(hash, at);
      }

      if (deleted.success && state && deleted.output.DeletedNode.FinalFields.Account === fund) {
        settled.set(deleted.output.DeletedNode.FinalFields.PreviousTxnID, { at, hash, state });
      }
    }
  }

  return { grants, settled, writes };
};

// ponytail: one page (the newest 200 of the fund's transactions). A grant or a settle older than that is not seen, so a
// receipt the cron was down for that long stays as it is; read more pages if a fund's history ever moves that fast.
const readBook = async (client: RpcClient, donor: DonorLayer) => {
  const [{ ledger, receipts }, entries] = await Promise.all([
    readReceipts(client, donor.wallet),
    readAccountTx(client, donor.wallet, 1),
  ]);

  return { donor, ledger, receipts, ...historyFacts(donor.wallet, entries) };
};

type Book = Awaited<ReturnType<typeof readBook>>;

/** The oldest write this fund owes: a receipt for a grant without one, or a locked receipt whose escrow has ended. */
const nextWrite = (book: Book) => {
  const held = new Set(book.receipts.map((receipt) => receipt.escrow));

  const mints = [...book.grants].flatMap(([escrow, at]) =>
    at >= RECEIPTS_SINCE_UNIX && !held.has(escrow)
      ? [{ at, escrow, tokenId: null, uri: receiptUri(escrow, book.settled.get(escrow)) }]
      : [],
  );

  const rewrites = book.receipts.flatMap((receipt) => {
    const settled = receipt.state === 'locked' ? book.settled.get(receipt.escrow) : undefined;

    return settled
      ? [
          {
            at: settled.at,
            escrow: receipt.escrow,
            tokenId: receipt.tokenId,
            uri: receiptUri(receipt.escrow, settled),
          },
        ]
      : [];
  });

  return [...rewrites, ...mints].toSorted((a, b) => a.at - b.at)[0] ?? null;
};

type Write = NonNullable<ReturnType<typeof nextWrite>>;

/** Only `tfMutable`: without `tfTransferable` nobody but the fund can ever hold it (xrpl.org NFTokenMint flags). */
const writeTx = (account: string, write: Write, sequence: number): TxJson =>
  write.tokenId === null
    ? {
        Account: account,
        Flags: TF_MUTABLE,
        NFTokenTaxon: RECEIPT_TAXON,
        Sequence: sequence,
        TransactionType: 'NFTokenMint',
        URI: encodeUri(write.uri),
      }
    : {
        Account: account,
        NFTokenID: write.tokenId,
        Sequence: sequence,
        TransactionType: 'NFTokenModify',
        URI: encodeUri(write.uri),
      };

const accountSequence = v.object({ account_data: v.object({ Sequence: v.number() }) });

// The Sequence of the ledger the receipts were read from, not the newest: a second run (another instance on the same
// seed) that read the same receipts fills the same Sequence, so only one of two mints for a grant can land. The other
// is refused tefPAST_SEQ and reads the ledger again.
const send = async (client: RpcClient, master: string, book: Book, write: Write) => {
  const { account_data } = v.parse(
    accountSequence,
    await client.request('account_info', { account: book.donor.wallet, ledger_index: book.ledger }),
  );

  const [sent] = await withRole(master, book.donor.id, (wallet) =>
    signAndSubmitAll(client, [writeTx(wallet.address, write, account_data.Sequence)], {
      confirmMainnet: false,
      sign: async (filled) => filled.map((tx) => wallet.sign(tx).tx_blob),
    }),
  );

  return sent.hash;
};

export type ReceiptSend = {
  donorId: DonorLayer['id'];
  escrow: string;
  kind: 'mint' | 'modify';
  uri: string;
} & ({ hash: string } | { error: string });

/**
 * Sends the receipt writes the funds owe, oldest first, one per fund and at most `sends` in all. Under ESCROW_SLOT, as
 * escrow creation signs with the same donor keys: a Sequence taken from under a grant would fail that grant. A send
 * refused for its Sequence reads the fund again and, if the write is still owed, sends once more.
 */
export const syncReceipts = async (
  client: RpcClient,
  master: string,
  sends = RECEIPT_SENDS,
): Promise<Array<ReceiptSend>> => {
  if (sends <= 0) {
    return [];
  }

  const books = await Promise.all(DONOR_LAYERS.map((donor) => readBook(client, donor)));

  const owed = books
    .flatMap((book) => {
      const write = nextWrite(book);

      return write ? [{ book, write }] : [];
    })
    .toSorted((a, b) => a.write.at - b.write.at);

  const release = owed.length > 0 ? await reserveResident(ESCROW_SLOT) : null;

  if (!release) {
    return [];
  }

  const done: Array<ReceiptSend> = [];
  let left = sends;

  try {
    for (const first of owed) {
      let { book, write }: { book: Book; write: Write | null } = first;

      for (let attempt = 0; write && left > 0; attempt++) {
        left--;
        const sent = {
          donorId: book.donor.id,
          escrow: write.escrow,
          kind: write.tokenId === null ? 'mint' : 'modify',
          uri: write.uri,
        } satisfies Omit<ReceiptSend, 'hash' | 'error'>;
        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        const result = await attemptReceipt(client, master, book, write);

        if (result.ok) {
          done.push({ ...sent, hash: result.hash });
          break;
        }

        if (attempt > 0 || !(result.error instanceof Error && isSequenceContention(result.error))) {
          done.push({
            ...sent,
            error: result.error instanceof Error ? result.error.message : String(result.error),
          });
          break;
        }

        // react-doctor-disable-next-line react-doctor/async-await-in-loop
        book = await readBook(client, book.donor);
        write = nextWrite(book);
      }
    }
  } finally {
    await release();
  }

  return done;
};

type Attempt = { ok: true; hash: string } | { ok: false; error: unknown };

const attemptReceipt = async (
  client: RpcClient,
  master: string,
  book: Book,
  write: Write,
): Promise<Attempt> => {
  try {
    return { hash: await send(client, master, book, write), ok: true };
  } catch (error) {
    return { error, ok: false };
  }
};

/** Every receipt the funds hold, with the mint and rewrites of it their recent history shows (newest last). */
export const readReceiptBook = async (client: RpcClient) =>
  (await Promise.all(DONOR_LAYERS.map((donor) => readBook(client, donor)))).flatMap((book) =>
    book.receipts.map((receipt) => ({
      ...receipt,
      donorId: book.donor.id,
      fund: book.donor.wallet,
      history: (book.writes.get(receipt.escrow) ?? []).toSorted((a, b) => a.at - b.at),
    })),
  );
