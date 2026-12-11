import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, count, db, eq, gte, isNull, sql } from 'void/db';
import { env } from 'void/env';
import { ClientError } from 'xrp-dev/client';
import { Wallet } from 'xrp-dev/wallet';
import { faucetGrant } from '../../db/schema.ts';
import { readAccount } from '../../src/xrpl/account.ts';
import {
  clientKey,
  DAILY_DRIPS,
  dripDecision,
  fundFromPublicFaucet,
  grantTestXrp,
  resolveIpDrips,
} from '../../src/xrpl/faucet.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';
import { serverClient } from '../../src/xrpl/serverClient.ts';

const TESTNET = 'xrpl:testnet';

const startOfUtcDay = () => new Date(new Date().setUTCHours(0, 0, 0, 0));

const STATUS = { already_funded: 409, already_granted: 409, daily_cap: 429, ip_cap: 429 } as const;

export const postBody = v.object({ address: classicAddress });

export const POST = defineHandler.withValidator({ body: postBody })(async (
  c,
  { body: { address } },
) => {
  if (env.XRPL_NETWORK !== TESTNET) {
    return c.json({ error: 'testnet only' }, 404);
  }

  if (!env.XRPL_FAUCET_SEED) {
    return c.json({ error: 'faucet not configured' }, 503);
  }

  const client = serverClient(TESTNET);

  const requester = clientKey(
    env.ECO_CHALLENGE_SECRET,
    c.req.header('cf-connecting-ip') ?? 'unknown',
  );

  const dayStartDate = startOfUtcDay();

  const grantedQuery = db
    .select({ address: faucetGrant.address })
    .from(faucetGrant)
    .where(eq(faucetGrant.address, address))
    .limit(1);

  const todayQuery = db
    .select({ n: count() })
    .from(faucetGrant)
    .where(gte(faucetGrant.grantedAt, dayStartDate));

  const fromIpQuery = (key: string) =>
    db
      .select({ n: count() })
      .from(faucetGrant)
      .where(and(eq(faucetGrant.client, key), gte(faucetGrant.grantedAt, dayStartDate)));

  const [destination, [granted, [today], fromIp]] = await Promise.all([
    readAccount(client, address),
    requester
      ? db.batch([grantedQuery, todayQuery, fromIpQuery(requester)])
      : db.batch([grantedQuery, todayQuery]).then(([g, t]) => [g, t, null] as const),
  ]);

  const ipDrips = resolveIpDrips(env.FAUCET_IP_DRIPS);
  const decision = dripDecision({
    alreadyGranted: granted.length > 0,
    destinationBalance: destination.status === 'active' ? destination.balance : null,
    dripsFromIpToday: fromIp?.[0] ? fromIp[0].n : null,
    dripsToday: today?.n ?? 0,
    ipDrips,
  });

  if (!decision.ok) {
    return c.json({ error: decision.reason }, STATUS[decision.reason]);
  }

  const dayStart = dayStartDate.getTime();

  const ipLimit =
    requester === null
      ? sql`1`
      : sql`(SELECT count(*) FROM faucet_grant WHERE client = ${requester} AND grantedAt >= ${dayStart}) < ${ipDrips}`;

  // Reserve atomically under both the per-address primary key and the daily/IP caps so concurrent requests cannot race past them.
  const reserved = await db.all<{ address: string }>(
    sql`INSERT OR IGNORE INTO faucet_grant (address, client, grantedAt)
      SELECT ${address}, ${requester}, ${Date.now()}
      WHERE (SELECT count(*) FROM faucet_grant WHERE grantedAt >= ${dayStart}) < ${DAILY_DRIPS}
        AND ${ipLimit}
      RETURNING address`,
  );

  if (reserved.length === 0) {
    const [existing, [ipToday]] = await Promise.all([
      db.query.faucetGrant.findFirst({
        columns: { address: true },
        where: eq(faucetGrant.address, address),
      }),
      requester ? fromIpQuery(requester) : [],
    ]);

    const reason = existing
      ? 'already_granted'
      : ipToday && ipToday.n >= ipDrips
        ? 'ip_cap'
        : 'daily_cap';

    return c.json({ error: reason }, STATUS[reason]);
  }

  const release = () =>
    db.delete(faucetGrant).where(and(eq(faucetGrant.address, address), isNull(faucetGrant.hash)));

  const wallet = Wallet.fromSeed(env.XRPL_FAUCET_SEED);
  let grant: Awaited<ReturnType<typeof grantTestXrp>>;

  try {
    grant = await grantTestXrp(client, {
      destination: address,
      distributor: {
        address: wallet.address,
        sign: async (txs) => txs.map((tx) => wallet.sign(tx).tx_blob),
      },
      refill: () => fundFromPublicFaucet(wallet.address, '1000', 'xrp.eco distributor refill'),
    });
  } catch (error) {
    // A timeout after submit may still settle on the ledger; keep the reservation so the same address cannot be paid twice.
    if (!(error instanceof ClientError && error.reason === 'timeout')) {
      await release();
    }

    throw error;
  } finally {
    wallet.destroy();
  }

  if (grant.status === 'refilling') {
    await release();

    return c.json(grant, 503);
  }

  await db.update(faucetGrant).set({ hash: grant.hash }).where(eq(faucetGrant.address, address));

  return c.json(grant);
});
