import type { InnerResult } from './batch.ts';

type BatchRow<T> = T & InnerResult & { landed: boolean };

// Pairs each sent item with its inner result (null = the batch skipped it) and totals what landed and what did not.
// An item is XRP (`drops`) or an RLUSD escrow (`micro`, `drops` 0n); the two are totalled apart, never added.
export const summarizeBatch = <T extends { drops: bigint; micro?: bigint }>(
  items: ReadonlyArray<T>,
  results: ReadonlyArray<InnerResult>,
) => {
  const rows: Array<BatchRow<T>> = items.map((item, index) => {
    const result = results[index] ?? { hash: '', result: null };

    return { ...item, ...result, landed: result.result === 'tesSUCCESS' };
  });

  const sum = (landed: boolean, amount: (row: T) => bigint) =>
    rows.reduce((total, row) => (row.landed === landed ? total + amount(row) : total), 0n);

  const drops = ({ drops: value }: T) => value;
  const micro = ({ micro: value }: T) => value ?? 0n;

  return {
    landedDrops: sum(true, drops),
    missedDrops: sum(false, drops),
    landedMicro: sum(true, micro),
    missedMicro: sum(false, micro),
    // Under ALL_OR_NOTHING one skipped inner means the ledger applied none of them.
    anySkipped: rows.some(({ result }) => result === null),
    rows,
  };
};
