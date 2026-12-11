import * as v from 'valibot';
import { defineHandler } from 'void';
import { env } from 'void/env';
import {
  openDemoAccounts,
  type OpenedAccount,
  refillDemo,
  type RefillDonor,
} from '../../src/demo/ops.ts';
import {
  fundProdSeedLedger,
  insertProdSeed,
  planProdSeed,
  type ProdSeedPlan,
  undoProdSeed,
} from '../../src/demo/prodSeed.ts';
import type { RefillPayment } from '../../src/demo/refill.ts';
import { ACCOUNTS_SLOT, PROD_SEED_SLOT, REFILL_SLOT } from '../../src/demo/slots.ts';
import { requireAdmin } from '../../src/lib/staff.ts';
import { reserveResident } from '../../src/relief/reservation.ts';
import { siteOrigin } from '../../src/xrpl/issuerDid.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';

const TESTNET = 'xrpl:testnet';

export const postBody = v.variant('action', [
  v.object({ action: v.literal('refill'), dryRun: v.optional(v.boolean()) }),
  v.object({ action: v.literal('open-accounts'), dryRun: v.optional(v.boolean()) }),
  // Runs again until it answers `complete`; `undo` deletes the rows (the ledger transactions stay).
  v.object({
    action: v.literal('prod-seed'),
    dryRun: v.optional(v.boolean()),
    undo: v.optional(v.boolean()),
  }),
]);

// One shape for every action. Refusals stay `c.json(..., status)`: Void leaves Response out of the typed output, and
// the client gets them as a FetchError.
type ActionResult = {
  donors?: Array<RefillDonor>;
  dryRun?: boolean;
  hashes?: Array<string>;
  opened?: Array<OpenedAccount>;
  payments?: Array<RefillPayment>;
  seed?: {
    complete: boolean;
    dryRun: boolean;
    hashes: Array<string>;
    plan?: ProdSeedPlan;
    removed?: Awaited<ReturnType<typeof undoProdSeed>>;
  };
};

export const POST = defineHandler.withValidator({ body: postBody })(async (
  c,
  { body },
): Promise<ActionResult | Response> => {
  // Every action signs with the server-held keys, and `prod-seed` with `undo` deletes rows: admins only, not staff.
  requireAdmin(c);

  // Testnet only: on any other network the answer is no, not "not configured".
  if (env.XRPL_NETWORK !== TESTNET) {
    return c.json({ error: 'testnet_only' }, 403);
  }

  const master = env.RELIEF_DEMO_SEED;

  if (!master) {
    return c.json({ error: 'not_configured' }, 503);
  }

  const client = historyClient(TESTNET);

  if (body.action === 'refill') {
    // The refill signs for the households and moves RLUSD, so one at a time: two at once would plan the same payments.
    const release = body.dryRun ? null : await reserveResident(REFILL_SLOT);

    if (!body.dryRun && !release) {
      return c.json({ error: 'refill_busy' }, 409);
    }

    try {
      const refilled = await refillDemo(client, master, { dryRun: body.dryRun ?? false });

      return refilled.ok
        ? {
            donors: refilled.donors,
            dryRun: refilled.dryRun,
            hashes: refilled.hashes,
            payments: refilled.payments,
          }
        : c.json({ error: refilled.reason }, 409);
    } finally {
      await release?.();
    }
  }

  if (body.action === 'open-accounts') {
    // Two runs at once would both see an account missing and ask the faucet twice.
    const release = body.dryRun ? null : await reserveResident(ACCOUNTS_SLOT);

    if (!body.dryRun && !release) {
      return c.json({ error: 'accounts_busy' }, 409);
    }

    try {
      return await openDemoAccounts(client, master, { dryRun: body.dryRun ?? false });
    } finally {
      await release?.();
    }
  }

  if (body.dryRun) {
    return { seed: { complete: false, dryRun: true, hashes: [], plan: planProdSeed(master) } };
  }

  // It sends gifts from the donors' accounts: two runs at once would both see an empty box and send them twice.
  const release = await reserveResident(PROD_SEED_SLOT);

  if (!release) {
    return c.json({ error: 'prod_seed_busy' }, 409);
  }

  try {
    if (body.undo) {
      return {
        seed: { complete: true, dryRun: false, hashes: [], removed: await undoProdSeed(master) },
      };
    }

    const origin = siteOrigin(env.AUTH_ORIGINS, c.req.url);
    const ledger = await fundProdSeedLedger(client, master, {
      budgetMs: 20_000,
      host: new URL(origin).host,
    });

    // The rows only once the ledger holds the accounts, so no box is shown before it exists.
    if (ledger.complete) {
      await insertProdSeed(master, { citations: ledger.citations, origin });
    }

    return { seed: { ...ledger, dryRun: false } };
  } finally {
    await release();
  }
});
