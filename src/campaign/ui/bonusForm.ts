const DAY_SECONDS = 86_400;

// The inputs are free text: a value only counts when it is plain digits within the field's width.
const parseCount = (text: string, maxDigits: number) =>
  new RegExp(`^\\d{1,${maxDigits}}$`).test(text) ? Number(text) : 0;

export const parseBonusForm = ({
  bonusDrops,
  days,
  hasWallet,
  topN,
}: {
  bonusDrops: bigint | null;
  days: string;
  hasWallet: boolean;
  topN: string;
}) => {
  const top = parseCount(topN, 4);
  const cashDays = parseCount(days, 3);
  const ready = hasWallet && bonusDrops !== null && bonusDrops > 0n && top > 0 && cashDays > 0;

  return { cashDays, ready, top };
};

export const bonusRule = ({
  bonusDrops,
  cashDays,
  deadlineMs,
  nowUnix,
  topN,
}: {
  bonusDrops: bigint | null;
  cashDays: number;
  deadlineMs: number;
  nowUnix: number;
  topN: number;
}) => ({
  bonusDrops: bonusDrops ?? 0n,
  cashByUnix: nowUnix + cashDays * DAY_SECONDS,
  deadlineUnix: Math.floor(deadlineMs / 1000),
  topN,
});
