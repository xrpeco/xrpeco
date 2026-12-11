import { fbs } from 'fbtee';
import { type OutboxEntry, offlineAssetBudget } from '../xrpl/offline.ts';

/** A voucher (MPT) amount in words; the token's technical name stays out of the screen. */
export const voucherCount = (count: bigint | number | string) =>
  fbs(
    [fbs.param('count', String(count)), ' voucher(s)'],
    'Pay and receive: number of vouchers; the param is how many',
  );

export type PayAsset = 'xrp' | 'rlusd' | `mpt:${string}`;

// What the payer may still spend in the chosen RLUSD or MPT balance; null for XRP, whose budget is offlineBudget.
export const assetBudget = (
  choice: PayAsset,
  held: { mpts: Array<{ count: string; id: string }>; rlusdMicro: string | null },
  entries: ReadonlyArray<OutboxEntry>,
  me: string,
): bigint | null => {
  if (choice === 'xrp') {
    return null;
  }

  if (choice === 'rlusd') {
    return offlineAssetBudget(entries, me, { kind: 'rlusd' }, BigInt(held.rlusdMicro ?? '0'));
  }

  const issuanceId = choice.slice(4);
  const count = held.mpts.find((item) => item.id === issuanceId)?.count ?? '0';

  return offlineAssetBudget(entries, me, { issuanceId, kind: 'mpt' }, BigInt(count));
};
