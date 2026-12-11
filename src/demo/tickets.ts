import { type AccountState, OWNER_RESERVE_DROPS, spendable } from '../xrpl/account.ts';
import { ticketCreateTx } from '../xrpl/offline.ts';

/** The ledger holds at most this many Tickets per account. */
const MAX_TICKETS = 250;

// A few fees' worth on top of the reserve, so a plan that just fits does not fail on the transaction cost.
const FEE_MARGIN_DROPS = 1000n;

/**
 * Each Ticket holds one owner reserve (0.2 XRP) until it is used. `have` is the proxy's Tickets now, as
 * `readReliefStatus` counts them (account_info's TicketCount).
 */
export const planTickets = ({
  account,
  count,
  have,
  state,
}: {
  account: string;
  count: number;
  have: number;
  state: AccountState;
}) => {
  if (!Number.isInteger(count) || count < 1) {
    throw new Error('--tickets needs a whole number of at least 1.');
  }

  if (have + count > MAX_TICKETS) {
    throw new Error(
      `The proxy has ${have} Tickets; ${MAX_TICKETS} is the most an account can hold.`,
    );
  }

  const reserveDrops = OWNER_RESERVE_DROPS * BigInt(count);

  return {
    affordable: spendable(state) >= reserveDrops + FEE_MARGIN_DROPS,
    reserveDrops,
    tx: ticketCreateTx(account, count),
  };
};
