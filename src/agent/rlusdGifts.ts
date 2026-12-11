import type { AccountTxEntry } from '../xrpl/ledger.ts';
import { giftMemo, purposeOf, readMemo } from '../xrpl/meaning.ts';
import { formatMicro, toRlusdFlows } from '../xrpl/rlusd.ts';

type Box = { id: string; title: string };

/** The RLUSD payments `account` sent, by what its trust line gave up; never added to the XRP gifts. */
export const rlusdSent = (
  account: string,
  entries: ReadonlyArray<AccountTxEntry>,
  issuer: string,
) => toRlusdFlows(account, entries, issuer).filter((flow) => flow.direction === 'out');

/** Each entry's transaction by its hash, for reading the memo a flow came with. */
export const txByHash = (entries: ReadonlyArray<AccountTxEntry>) =>
  new Map(
    entries.flatMap((entry) => {
      const tx = entry.tx_json ?? entry.tx;
      const hash = entry.hash ?? tx?.hash;

      return tx && hash ? [[hash, tx] as const] : [];
    }),
  );

/** One row per RLUSD gift to a known donation box; `rlusd` is the amount as text, in RLUSD. */
export const rlusdGiftRows = (
  sent: ReturnType<typeof rlusdSent>,
  entries: ReadonlyArray<AccountTxEntry>,
  boxes: ReadonlyMap<string, Box>,
  origin: string,
  jst: (ms: number | null) => string | null,
) => {
  const txs = txByHash(entries);

  return sent.flatMap((flow) => {
    const box = boxes.get(flow.counterparty);
    const tx = txs.get(flow.hash);

    return box
      ? [
          {
            box: box.title,
            date: jst(flow.closedAt),
            message: (tx && readMemo(tx, 'gift', giftMemo)?.message) ?? flow.message,
            purpose: purposeOf(flow.purpose),
            receipt: `${origin}/tx/${flow.hash}`,
            rlusd: formatMicro(flow.micro),
            url: `${origin}/c/${box.id}`,
          },
        ]
      : [];
  });
};
