import type { AccountTxEntry } from '../xrpl/ledger.ts';
import { giftMemo, readMemo } from '../xrpl/meaning.ts';

// Step 1 is the wallet, 2 the test XRP, 3 the first gift. Step 3 is reached as soon as the wallet is funded.
export function currentJourneyStep(hasWallet: boolean, funded: boolean): 1 | 2 | 3 {
  if (!hasWallet) {
    return 1;
  }

  return funded ? 3 : 2;
}

// Step 3 is done once this wallet's newest history holds a gift it sent: every box gift carries the xrp.eco/gift/v1
// memo (src/xrpl/gift.ts, rlusd.ts), so no server lookup of the box accounts is needed.
export const hasGiven = (address: string, entries: ReadonlyArray<AccountTxEntry>) =>
  entries.some((entry) => {
    const tx = entry.tx_json ?? entry.tx;
    const result = typeof entry.meta === 'object' ? entry.meta.TransactionResult : entry.meta;

    return (
      tx?.Account === address &&
      result === 'tesSUCCESS' &&
      readMemo({ Memos: tx.Memos }, 'gift', giftMemo) !== null
    );
  });

// Step 4 is done once this wallet's newest history holds a successful EscrowCancel it submitted.
export const hasReturned = (address: string, entries: ReadonlyArray<AccountTxEntry>) =>
  entries.some((entry) => {
    const tx = entry.tx_json ?? entry.tx;
    const result = typeof entry.meta === 'object' ? entry.meta.TransactionResult : entry.meta;

    return (
      tx?.Account === address && tx.TransactionType === 'EscrowCancel' && result === 'tesSUCCESS'
    );
  });
