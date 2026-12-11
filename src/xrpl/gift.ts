import type { TxJson } from 'xrp-dev/codec';
import { sha256 } from 'xrp-dev/crypto';
import { bytesToHex } from 'xrp-dev/crypto';
import { utf8 } from './hex.ts';
import { MESSAGE_MAX } from './ledger.ts';
import { GIFT_PURPOSE, type GiftPurpose, memo } from './meaning.ts';

/**
 * A donation Payment that says what it is on the ledger (docs/transactions.md): the DestinationTag is the purpose,
 * the memo names the box and carries the donor's note, and the InvoiceID is the same for the same form submission,
 * so a second copy of one gift can be told from a new one by whoever reads the ledger. The ledger does not refuse a
 * repeated InvoiceID and nothing here counts it again: it is a mark, not a guard. `nonce` belongs to one donation attempt.
 */
export const giftPayment = ({
  account,
  box,
  destination,
  drops,
  message,
  nonce,
  purpose = 'general',
}: {
  account: string;
  box: string;
  destination: string;
  drops: bigint;
  message?: string;
  nonce: string;
  purpose?: GiftPurpose;
}): TxJson => {
  const note = message?.trim().slice(0, MESSAGE_MAX);

  return {
    Account: account,
    Amount: String(drops),
    Destination: destination,
    DestinationTag: GIFT_PURPOSE[purpose],
    InvoiceID: bytesToHex(
      sha256(utf8(['xrp.eco/gift', account, box, String(drops), nonce].join('\n'))),
    ),
    Memos: [memo('gift', note ? { box, message: note } : { box })],
    TransactionType: 'Payment',
  };
};
