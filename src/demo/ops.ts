import { NETWORK_PRESETS, type RpcClient } from 'xrp-dev/client';
import type { TxJson } from 'xrp-dev/codec';
import { openEscrowCount } from '../relief/engine.ts';
import { readDonorEscrowObjects, readReliefEscrows, submitAs, withRole } from '../relief/ledger.ts';
import { readAccount } from '../xrpl/account.ts';
import { RLUSD_TESTNET_ISSUER, rlusdAmount, trustSetRlusdTx } from '../xrpl/escrow.ts';
import { memo, withMeaning } from '../xrpl/meaning.ts';
import { RELIEF_ROLES } from './keys.ts';
import { lastCycle, planRefill, rlusdHeld, type RefillPayment } from './refill.ts';
import { DONOR_LAYERS, MOCK_HOUSEHOLDS } from './scenario.ts';

export type RefillDonor = {
  /** RLUSD the donor holds once the payments have landed (planned, in a dry run). */
  after: number;
  id: string;
  incoming: number;
  /** What one hh-sato cycle locks in this donor, from its last escrow. */
  need: number;
  now: number;
};

type RefillResult =
  | { ok: false; reason: 'escrows_open' }
  | {
      donors: Array<RefillDonor>;
      dryRun: boolean;
      hashes: Array<string>;
      ok: true;
      payments: Array<RefillPayment>;
    };

const roundCents = (value: number) => Math.round(value * 100) / 100;

/**
 * Each household pays back its donors. Nothing happens while a relief escrow is still open: its claim codes and
 * proxies need the households' RLUSD untouched. A second run finds balances of zero and plans nothing.
 */
export const refillDemo = async (
  client: RpcClient,
  master: string,
  { dryRun }: { dryRun: boolean },
): Promise<RefillResult> => {
  const escrows = await readReliefEscrows(client);

  // The history read stops at DONOR_PAGES, but an escrow is a ledger object however old it is: a ledger-side open
  // escrow blocks the refill even when its create is out of view.
  const onLedger = (await readDonorEscrowObjects(client)).flat();

  if (onLedger.length > 0 || openEscrowCount(escrows) > 0) {
    return { ok: false, reason: 'escrows_open' };
  }

  const balances = Object.fromEntries(
    await Promise.all(
      MOCK_HOUSEHOLDS.map(
        async (household) =>
          [household.id, (await rlusdHeld(client, household.wallet)) ?? 0] as const,
      ),
    ),
  );

  const payments = planRefill(
    escrows.filter((escrow) => escrow.status === 'claimed'),
    balances,
  );

  const readDonors = () =>
    Promise.all(
      DONOR_LAYERS.map(
        async (donor) => [donor.id, (await rlusdHeld(client, donor.wallet)) ?? 0] as const,
      ),
    );

  const before = await readDonors();
  const hashes: Array<string> = [];

  if (!dryRun) {
    for (const household of MOCK_HOUSEHOLDS) {
      const txs = payments
        .filter((payment) => payment.householdId === household.id)
        .flatMap((payment): Array<TxJson> => {
          const donor = DONOR_LAYERS.find((item) => item.id === payment.donorId);

          return donor
            ? [
                {
                  Account: household.wallet,
                  Amount: rlusdAmount(payment.amountRlusd, RLUSD_TESTNET_ISSUER),
                  Destination: donor.wallet,
                  Memos: [memo('control', { action: 'refill', reason: 'demo refill' })],
                  TransactionType: 'Payment',
                },
              ]
            : [];
        });

      if (txs.length > 0) {
        hashes.push(
          // One household at a time, to stay inside the public node's per-IP limit.
          // react-doctor-disable-next-line react-doctor/async-await-in-loop
          ...(await withRole(master, household.id, (wallet) => submitAs(client, wallet, txs))),
        );
      }
    }
  }

  const need = lastCycle(escrows, 'hh-sato');
  const settled = hashes.length === 0 ? null : new Map(await readDonors());

  return {
    donors: before.map(([id, now]) => {
      const incoming = roundCents(
        payments
          .filter((payment) => payment.donorId === id)
          .reduce((sum, payment) => sum + payment.amountRlusd, 0),
      );

      return {
        after: settled?.get(id) ?? roundCents(now + incoming),
        id,
        incoming,
        need: need[id] ?? 0,
        now,
      };
    }),
    dryRun,
    hashes,
    ok: true,
    payments,
  };
};

export type OpenedAccount = { address: string; role: string };

/**
 * Faucets the accounts the seed derives that are not on the ledger yet and opens missing RLUSD trust lines. Accounts
 * on the ledger are left alone, so a second run sends nothing.
 */
// ponytail: one account at a time, a few seconds each; a brand-new seed (every role missing) makes one long request.
export const openDemoAccounts = async (
  client: RpcClient,
  master: string,
  { dryRun }: { dryRun: boolean },
) => {
  const roles = RELIEF_ROLES.map(([role]) => role);

  const accounts = await Promise.all(
    roles.map(async (role) => {
      // reliefWallet refuses a seed that derives other addresses than scenario.ts pins.
      const address = await withRole(master, role, async (wallet) => wallet.address);

      return { address, role, status: (await readAccount(client, address)).status };
    }),
  );

  const opened: Array<OpenedAccount> = accounts
    .filter((account) => account.status !== 'active')
    .map(({ address, role }) => ({ address, role }));

  const hashes: Array<string> = [];
  const { faucet } = NETWORK_PRESETS['xrpl:testnet'];

  if (dryRun || opened.length === 0) {
    return { dryRun, hashes, opened };
  }

  if (!faucet) {
    throw new Error('The testnet preset has no public faucet URL.');
  }

  const holdsRlusd = new Set<string>([
    ...DONOR_LAYERS.map((donor) => donor.id),
    ...MOCK_HOUSEHOLDS.map((household) => household.id),
  ]);

  for (const { address, role } of opened) {
    const response = await fetch(faucet, {
      body: JSON.stringify({ destination: address, userAgent: 'xrp.eco relief demo' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
      signal: AbortSignal.timeout(8000),
    });

    if (!response.ok) {
      throw new Error(`The public testnet faucet refused ${role} with HTTP ${response.status}.`);
    }

    for (let attempt = 0; (await readAccount(client, address)).status !== 'active'; attempt++) {
      if (attempt === 30) {
        throw new Error(`${role} was not funded within 60 seconds.`);
      }

      await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    if (holdsRlusd.has(role)) {
      const trustLine = withMeaning(
        trustSetRlusdTx({ account: address, issuer: RLUSD_TESTNET_ISSUER }),
      );

      hashes.push(
        ...(await withRole(master, role, (wallet) => submitAs(client, wallet, [trustLine]))),
      );
    }
  }

  return { dryRun, hashes, opened };
};
