import { expect, test } from 'vite-plus/test';
import { summarizeHoldings } from '../holdings.ts';

test('counts what an account holds by kind, and files an unknown type under other', () => {
  const counts = summarizeHoldings([
    { LedgerEntryType: 'Escrow' },
    { LedgerEntryType: 'Escrow' },
    { LedgerEntryType: 'Ticket' },
    { LedgerEntryType: 'RippleState' },
    { LedgerEntryType: 'MPToken' },
    { LedgerEntryType: 'MPTokenIssuance' },
    { LedgerEntryType: 'Credential' },
    { LedgerEntryType: 'Check' },
    { LedgerEntryType: 'SomeFutureType' },
    // An object key that is also a property of every object must not be read as a kind.
    { LedgerEntryType: 'toString' },
  ]);

  expect(counts).toEqual({
    checks: 1,
    credentials: 1,
    escrows: 2,
    other: 2,
    tickets: 1,
    tokens: 1,
    vouchers: 2,
  });
});

test('an account with nothing on the ledger counts zero of everything', () => {
  expect(Object.values(summarizeHoldings([])).every((count) => count === 0)).toBe(true);
});
