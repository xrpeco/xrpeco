import type { RpcClient } from 'xrp-dev/client';
import type { LedgerEscrow } from '../relief/engine.ts';
import { RLUSD_TESTNET_ISSUER } from '../xrpl/escrow.ts';
import { formatMicro, readRlusdLine } from '../xrpl/rlusd.ts';

/** The RLUSD an account holds from the testnet issuer, or null when it has no trust line (or is not on the ledger). */
export const rlusdHeld = async (client: RpcClient, account: string) => {
  const line = await readRlusdLine(client, account, RLUSD_TESTNET_ISSUER);

  return line === null ? null : Number(formatMicro(line.balance));
};

export type RefillPayment = {
  amountRlusd: number;
  donorId: LedgerEscrow['donorId'];
  householdId: string;
};

const cents = (rlusd: number) => Math.round(rlusd * 100);

/**
 * `claimed` must be newest first (readReliefEscrows order): a household's balance is its latest claims, so those are
 * repaid first and it never pays out more than it holds. A second run finds balances of zero and plans nothing.
 */
export const planRefill = (
  claimed: ReadonlyArray<Pick<LedgerEscrow, 'lockedRlusd' | 'donorId' | 'householdId'>>,
  balances: Readonly<Record<string, number>>,
): Array<RefillPayment> => {
  const available = new Map(Object.entries(balances).map(([id, rlusd]) => [id, cents(rlusd)]));
  const owed = new Map<string, RefillPayment & { cents: number }>();

  for (const grant of claimed) {
    const left = available.get(grant.householdId) ?? 0;
    const pay = Math.min(cents(grant.lockedRlusd), left);

    if (pay <= 0) {
      continue;
    }

    available.set(grant.householdId, left - pay);

    const key = `${grant.householdId}|${grant.donorId}`;
    const soFar = owed.get(key)?.cents ?? 0;

    owed.set(key, {
      amountRlusd: 0,
      cents: soFar + pay,
      donorId: grant.donorId,
      householdId: grant.householdId,
    });
  }

  return [...owed.values()].map(({ cents: total, ...payment }) => ({
    ...payment,
    amountRlusd: total / 100,
  }));
};

/** A household's newest escrow per donor. `escrows` must be newest first (readReliefEscrows order). */
export const lastCycle = (
  escrows: ReadonlyArray<Pick<LedgerEscrow, 'lockedRlusd' | 'donorId' | 'householdId'>>,
  householdId: string,
): Partial<Record<LedgerEscrow['donorId'], number>> => {
  const newest: Partial<Record<LedgerEscrow['donorId'], number>> = {};

  for (const escrow of escrows) {
    if (escrow.householdId === householdId && newest[escrow.donorId] === undefined) {
      newest[escrow.donorId] = escrow.lockedRlusd;
    }
  }

  return newest;
};
