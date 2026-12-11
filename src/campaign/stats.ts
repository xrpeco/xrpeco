import type { Flow } from '../xrpl/ledger.ts';
import { purposeNamed } from '../xrpl/meaning.ts';
import { formatXrp } from '../xrpl/network.ts';
import { formatMicro, type RlusdFlow } from '../xrpl/rlusd.ts';

const DAY_MS = 86_400_000;

export type GiftStats = {
  average: bigint;
  count: number;
  donors: number;
  last: number | null;
  median: bigint;
  total: bigint;
};

const isBeforeOpening = (flow: Flow, openedAt: number) =>
  flow.closedAt === null || flow.closedAt < openedAt;

/** Gifts to the box: incoming flows closed on the ledger after it opened, so faucet funding or the organizer's
 * earlier top-ups do not count toward the goal. A flow without a close time cannot be placed, so it is left out. */
export const giftsSince = (flows: ReadonlyArray<Flow>, openedAt: number) =>
  flows.filter((flow) => flow.direction === 'in' && !isBeforeOpening(flow, openedAt));

/** Orders hashes the same way for every reader (ledger order breaks ties with the hash). */
export const byHash = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The smallest gift that folds a crane: the page's smallest quick amount. Below it a crane would cost a drop, and a
 * thousand of them (満願) a thousandth of an XRP sent from one spare account.
 */
export const CRANE_MIN_DROPS = 1_000_000n;

/** Gifts that fold a crane. Totals still count every gift; only the cranes, and with them 満願, have a floor. */
export const cranesOf = (gifts: ReadonlyArray<Flow>) =>
  gifts.filter((gift) => gift.drops >= CRANE_MIN_DROPS);

export const giftStats = (donations: ReadonlyArray<Flow>): GiftStats => {
  const amounts = donations.map((flow) => flow.drops).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const total = amounts.reduce((sum, drops) => sum + drops, 0n);
  const count = amounts.length;
  const middle = Math.floor(count / 2);

  const median =
    count === 0
      ? 0n
      : count % 2
        ? amounts[middle]!
        : (amounts[middle - 1]! + amounts[middle]!) / 2n;

  const dates = donations.flatMap((flow) => (flow.closedAt === null ? [] : [flow.closedAt]));

  return {
    average: count === 0 ? 0n : total / BigInt(count),
    count,
    donors: new Set(donations.map((flow) => flow.counterparty)).size,
    last: dates.length === 0 ? null : Math.max(...dates),
    median,
    total,
  };
};

/** Whole percent toward the goal, capped at 100 for the bar (the text shows the real amount). */
export const goalPercent = (received: bigint, goalDrops: number) =>
  goalDrops <= 0 ? 0 : Math.min(100, Number((received * 100n) / BigInt(goalDrops)));

/** Days until the deadline, rounded up; 0 once it has passed. */
export const daysLeft = (deadline: number, now: number) =>
  Math.max(0, Math.ceil((deadline - now) / DAY_MS));

/** A box with a deadline behind it: the page shows "Ended" and the app offers no way to give to it. */
export const hasEnded = (deadline: number | null, now: number) =>
  deadline !== null && daysLeft(deadline, now) === 0;

export const cell = (value: string) =>
  /[",\r\n]/.test(value) ? `"${value.replaceAll('"', '""')}"` : value;

// Memos and labels are written by strangers. A spreadsheet runs a cell that starts with = + - @ as a formula, so
// such text gets a leading apostrophe, which the spreadsheet hides.
export const escapeCsvFormula = (value: string) =>
  /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;

// What a gift is for, by the name docs/transactions.md gives its DestinationTag. A gift without a tag counts as
// general, as before the tags existed; a tag xrpeco does not define stays a number; money going out has no purpose.
const purposeName = (flow: Pick<Flow, 'direction' | 'purpose'>) => {
  if (flow.direction === 'out') {
    return '';
  }

  if (flow.purpose === undefined) {
    return 'general';
  }

  return purposeNamed(flow.purpose) ?? String(flow.purpose);
};

/** XRP and RLUSD rows share one table: `amount` is in the unit `currency` names, never converted. RLUSD rows follow the
 * XRP ones in the order given. */
export const flowsCsv = (
  flows: ReadonlyArray<Flow>,
  labels: ReadonlyMap<string, string>,
  explorer?: (hash: string) => string,
  rlusd: ReadonlyArray<RlusdFlow> = [],
) =>
  [
    [
      'date',
      'direction',
      'counterparty',
      'label',
      'amount',
      'currency',
      'message',
      'hash',
      'ledger',
      'explorer',
      'purpose',
      'source_tag',
    ],
    ...[
      ...flows.map((flow) => ({ amount: formatXrp(flow.drops), currency: 'XRP', flow })),
      ...rlusd.map((flow) => ({ amount: formatMicro(flow.micro), currency: 'RLUSD', flow })),
    ].map(({ amount, currency, flow }) => [
      flow.closedAt === null ? '' : new Date(flow.closedAt).toISOString(),
      flow.direction,
      flow.counterparty,
      escapeCsvFormula(labels.get(flow.counterparty) ?? ''),
      amount,
      currency,
      escapeCsvFormula(flow.message ?? ''),
      flow.hash,
      flow.ledger === undefined ? '' : String(flow.ledger),
      explorer ? explorer(flow.hash) : '',
      purposeName(flow),
      flow.sourceTag === undefined ? '' : String(flow.sourceTag),
    ]),
  ]
    .map((row) => row.map(cell).join(','))
    .join('\n');
