import { expect, test } from 'vite-plus/test';
import { planTickets } from '../tickets.ts';

const proxy = 'rwGPvejSSFi5eELYE8jt4va5bpF5EuYh1r';

const funded = (drops: bigint, ownerCount = 0) =>
  ({
    balance: drops,
    lastTx: null,
    ledgerIndex: 1,
    ownerCount,
    reserves: { base: 1_000_000n, increment: 200_000n },
    status: 'active',
  }) as const;

test('N Tickets reserve 0.2 XRP each and become one TicketCreate from the proxy', () => {
  const plan = planTickets({ account: proxy, count: 5, have: 0, state: funded(50_000_000n) });

  expect(plan.reserveDrops).toBe(1_000_000n);
  expect(plan.tx).toEqual({ Account: proxy, TicketCount: 5, TransactionType: 'TicketCreate' });
  expect(plan.affordable).toBe(true);
});

test('a proxy that cannot cover the reserve above its own is flagged, not planned away', () => {
  // 1 XRP base reserve + 1 object (0.2) leaves 0.1 XRP free: not enough for even one Ticket.
  expect(
    planTickets({ account: proxy, count: 1, have: 0, state: funded(1_300_000n, 1) }).affordable,
  ).toBe(false);
  expect(
    planTickets({ account: proxy, count: 1, have: 0, state: { status: 'missing' } }).affordable,
  ).toBe(false);
});

// An account holds at most 250 Tickets.
test('a count that is not a whole number, or that passes the ledger limit, is refused', () => {
  const state = funded(50_000_000n);

  expect(() => planTickets({ account: proxy, count: 0, have: 0, state })).toThrow(/whole number/);
  expect(() => planTickets({ account: proxy, count: 2.5, have: 0, state })).toThrow(/whole number/);
  expect(() => planTickets({ account: proxy, count: 11, have: 240, state })).toThrow(/250/);
  expect(planTickets({ account: proxy, count: 10, have: 240, state }).tx.TicketCount).toBe(10);
});
