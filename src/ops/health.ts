import * as v from 'valibot';
import { db, sql } from 'void/db';
import { env } from 'void/env';
import { kv } from 'void/kv';
import { storage } from 'void/storage';
import { Wallet } from 'xrp-dev/wallet';
import { openRouterModels, readModelStatus } from '../agent/openRouter.ts';
import { isTurnBudgetHigh } from '../call/turnUsage.ts';
import { readStoredTurnUsage } from '../call/turnUsageStore.ts';
import { readAccount, spendable } from '../xrpl/account.ts';
import { readLedgerRules } from '../xrpl/ledgerRules.ts';
import { rippleDate } from '../xrpl/rippleTime.ts';
import { serverClient } from '../xrpl/serverClient.ts';
import { type Binding, healthReport } from './healthReport.ts';

// Long enough for a cold D1 replica, short enough that a monitor's 30 s budget sees the answer.
const BINDING_TIMEOUT_MS = 3000;

// Covers one failover hop: serverClient gives each node 6 s.
const LEDGER_TIMEOUT_MS = 13_000;

const validatedLedger = v.object({
  ledger: v.object({ close_time: v.number(), ledger_index: v.union([v.number(), v.string()]) }),
});

const deadline = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  Promise.race([
    promise,
    new Promise<never>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
  ]);

const passes = <T>(probe: () => Promise<T>) =>
  deadline(probe(), BINDING_TIMEOUT_MS).then(
    () => true,
    () => false,
  );

// A cron passes its scheduled bindings: inside a cron on Cloudflare, `void/env` read secrets as unset (crons/relief.ts).
export const healthEnv = v.object({
  AI_PROVIDER: v.optional(v.picklist(['openrouter', 'workers-ai']), 'openrouter'),
  XRPL_FAUCET_SEED: v.optional(v.string()),
  XRPL_NETWORK: v.optional(v.picklist(['xrpl:mainnet', 'xrpl:testnet']), 'xrpl:testnet'),
});

type HealthEnv = v.InferOutput<typeof healthEnv>;

/** The distribution account of the testnet faucet; null on mainnet or without a seed. */
export const faucetAddress = ({
  XRPL_FAUCET_SEED,
  XRPL_NETWORK,
}: Pick<HealthEnv, 'XRPL_FAUCET_SEED' | 'XRPL_NETWORK'> = env) => {
  if (XRPL_NETWORK !== 'xrpl:testnet' || !XRPL_FAUCET_SEED) {
    return null;
  }

  const wallet = Wallet.fromSeed(XRPL_FAUCET_SEED);
  const { address } = wallet;
  wallet.destroy();

  return address;
};

/** Reads only: a missing KV key or R2 object still proves the binding answers. */
export const checkHealth = async (values: HealthEnv = env) => {
  const client = serverClient(values.XRPL_NETWORK);
  const faucet = faucetAddress(values);
  const started = Date.now();

  const [d1, kvUp, r2, ledger, faucetState, turnUsage, rules, models] = await Promise.all([
    passes(() => db.run(sql`select 1`)),
    passes(() => kv.get('health:probe')),
    passes(() => storage.head('health-probe')),
    deadline(client.request('ledger', { ledger_index: 'validated' }), LEDGER_TIMEOUT_MS).then(
      (r) => v.parse(validatedLedger, r).ledger,
      () => null,
    ),
    faucet
      ? deadline(readAccount(client, faucet), LEDGER_TIMEOUT_MS).catch(() => null)
      : Promise.resolve(null),
    readStoredTurnUsage(),
    deadline(readLedgerRules(client), LEDGER_TIMEOUT_MS).catch(() => null),
    values.AI_PROVIDER === 'openrouter'
      ? readModelStatus(openRouterModels(), AbortSignal.timeout(BINDING_TIMEOUT_MS))
      : Promise.resolve(null),
  ]);

  const failed = (
    [
      ['d1', d1],
      ['kv', kvUp],
      ['r2', r2],
    ] satisfies Array<[Binding, boolean]>
  ).flatMap(([binding, up]) => (up ? [] : [binding]));

  return {
    ...healthReport({
      failed,
      faucetSpendable: faucetState ? spendable(faucetState) : null,
      ledgerClosedAt: ledger ? rippleDate(ledger.close_time) : null,
      models,
      now: new Date(),
      rules,
      turnBudgetHigh: isTurnBudgetHigh(turnUsage, new Date()),
    }),
    checkedAtMs: started,
    elapsedMs: Date.now() - started,
    faucet,
    ledger: ledger ? Number(ledger.ledger_index) : null,
    models,
    network: values.XRPL_NETWORK,
  };
};

export type HealthSnapshot = Awaited<ReturnType<typeof checkHealth>>;
