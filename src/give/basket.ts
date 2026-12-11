import { BATCH_MAX } from '../xrpl/batch.ts';
import { formatXrp, parseXrp } from '../xrpl/network.ts';

/** The fee for the transactions sent: one payment goes alone at the base fee; two or more form a batch of ten drops times two, plus one per payment. */
export const batchFeeDrops = (payments: number) =>
  payments === 1 ? 10n : BigInt(payments + 2) * 10n;

/** Boxes in the URL that the page can select, capped at what one batch can send. */
export const initialSelection = (campaigns: Array<{ id: string }>, wanted: Array<string>) => {
  const wantedIds = new Set(wanted);

  return campaigns.flatMap(({ id }) => (wantedIds.has(id) ? [id] : [])).slice(0, BATCH_MAX);
};

/** Drops for each basket box, or null where the amount is not a positive XRP value. */
export const basketDrops = (basket: Array<string>, amounts: Record<string, string>) =>
  basket.map((id) => parseXrp(amounts[id] ?? ''));

export const basketReady = (drops: Array<bigint | null>) =>
  drops.length > 0 && drops.every((value) => value !== null && value > 0n);

export const basketSum = (drops: Array<bigint | null>) =>
  drops.reduce<bigint>((total, value) => total + (value ?? 0n), 0n);

export const exceedsBalance = (total: bigint, feeDrops: bigint, available: bigint | null) =>
  available !== null && total + feeDrops > available;

/** Splits a whole amount evenly; the first box takes the remainder so the sum is exact. */
export const splitEvenly = (ids: Array<string>, whole: bigint): Record<string, string> => {
  const count = BigInt(ids.length);
  const share = whole / count;
  const rest = whole - share * count;
  return Object.fromEntries(
    ids.map((id, index) => [id, formatXrp(index === 0 ? share + rest : share)]),
  );
};

/** The reminder repeats an amount only when every chosen box has the same one. */
export const sharedAmount = (selected: Array<string>, amounts: Record<string, string>) => {
  const [first, ...rest] = selected;
  const value = first === undefined ? undefined : amounts[first];
  return value && rest.every((id) => amounts[id] === value) ? value : '';
};
