import * as v from 'valibot';

const ledgerObject = v.object({ LedgerEntryType: v.string() });

const KINDS = {
  Check: 'checks',
  Credential: 'credentials',
  Escrow: 'escrows',
  MPToken: 'vouchers',
  MPTokenIssuance: 'vouchers',
  RippleState: 'tokens',
  Ticket: 'tickets',
} as const;

type HoldingKind = (typeof KINDS)[keyof typeof KINDS] | 'other';

const isKnown = (type: string): type is keyof typeof KINDS => Object.hasOwn(KINDS, type);

// Counts what `account_objects` lists for an account. That list is not the owner count: an escrow, a check or a
// credential also appears under the account it is addressed to, which pays no reserve for it. The reserve comes from
// `account_info` (`spendable` in account.ts).
export const summarizeHoldings = (objects: ReadonlyArray<unknown>): Record<HoldingKind, number> => {
  const counts: Record<HoldingKind, number> = {
    checks: 0,
    credentials: 0,
    escrows: 0,
    other: 0,
    tickets: 0,
    tokens: 0,
    vouchers: 0,
  };

  for (const { LedgerEntryType: type } of v.parse(v.array(ledgerObject), objects)) {
    counts[isKnown(type) ? KINDS[type] : 'other'] += 1;
  }

  return counts;
};
