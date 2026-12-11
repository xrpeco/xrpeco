import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, db, eq, gte, inArray, isNotNull, sql } from 'void/db';
import { env } from 'void/env';
import { ClientError } from 'xrp-dev/client';
import { Wallet } from 'xrp-dev/wallet';
import { campaign, campaignUpdate, ledgerFlow, rlusdFlow, serverSigning } from '../../db/schema.ts';
import { CAMPAIGN_ID } from '../../src/campaign/id.ts';
import { proofName } from '../../src/campaign/proofName.ts';
import {
  type SenbazuruReport,
  senbazuruCreateTx,
  verifiedReportTx,
} from '../../src/campaign/senbazuru.ts';
import { CRANE_MIN_DROPS } from '../../src/campaign/stats.ts';
import { consumeChallenge } from '../../src/fate/consumeChallenge.ts';
import { provesAccount } from '../../src/fate/walletProof.ts';
import { D1_MAX_PARAMS, inChunks } from '../../src/lib/d1.ts';
import { claimReservation } from '../../src/lib/reservation.ts';
import { ECO_APP } from '../../src/xrpl/app.ts';
import { readCredential } from '../../src/xrpl/credential.ts';
import { hex } from '../../src/xrpl/schemas.ts';
import { signAndSubmitAll } from '../../src/xrpl/send.ts';
import { historyClient, serverClient } from '../../src/xrpl/serverClient.ts';
import { verifierAddress, verifierSeed } from '../../src/xrpl/verifier.ts';
const PAYOUT_MIN_DROPS = Number(CRANE_MIN_DROPS);
const PAYOUT_MIN_MICRO = 1_000_000;

export const getQuery = v.object({ campaign: CAMPAIGN_ID });

export const postBody = v.object({
  campaign: CAMPAIGN_ID,
  challenge: v.pipe(v.string(), v.minLength(1), v.maxLength(512)),
  publicKey: hex(66, 66),
  signature: hex(2, 200),
});

// What the ledger, not the box, says: the first payout the box's spending reports cite that its own validated flows
// show it sent (XRP or RLUSD), and how many different accounts gave to it since it opened (one crane per donor).
const verify = async (box: Box): Promise<SenbazuruReport | null> => {
  const reports = await db
    .select({ txHashes: campaignUpdate.txHashes })
    .from(campaignUpdate)
    .where(eq(campaignUpdate.campaignId, box.id));

  const cited = [
    ...new Set(reports.flatMap((report) => report.txHashes.map((hash) => hash.toUpperCase()))),
  ];

  if (cited.length === 0) {
    return null;
  }

  // A payout of a drop would earn the thank-you for nothing; one XRP (or one RLUSD) is the floor, as for a crane.
  // Three binds go to the box id, direction and floor; every other bind is a cited hash.
  const payoutQueries = inChunks(cited, D1_MAX_PARAMS - 3).flatMap((hashes) => [
    db
      .select({ hash: ledgerFlow.hash })
      .from(ledgerFlow)
      .where(
        and(
          eq(ledgerFlow.campaignId, box.id),
          eq(ledgerFlow.direction, 'out'),
          gte(ledgerFlow.drops, PAYOUT_MIN_DROPS),
          inArray(ledgerFlow.hash, hashes),
        ),
      ),
    db
      .select({ hash: rlusdFlow.hash })
      .from(rlusdFlow)
      .where(
        and(
          eq(rlusdFlow.campaignId, box.id),
          eq(rlusdFlow.direction, 'out'),
          gte(rlusdFlow.micro, PAYOUT_MIN_MICRO),
          inArray(rlusdFlow.hash, hashes),
        ),
      ),
  ]);

  // One D1 round-trip: the donors of the box and the payouts the reports cite.
  const [fromXrp, fromRlusd, ...paid] = await db.batch([
    db
      .select({ account: ledgerFlow.counterparty })
      .from(ledgerFlow)
      .where(
        and(
          eq(ledgerFlow.campaignId, box.id),
          eq(ledgerFlow.direction, 'in'),
          gte(ledgerFlow.drops, 1),
          isNotNull(ledgerFlow.closedAt),
          sql`${ledgerFlow.closedAt} >= ${box.createdAt.getTime()}`,
        ),
      )
      .groupBy(ledgerFlow.counterparty),
    db
      .select({ account: rlusdFlow.counterparty })
      .from(rlusdFlow)
      .where(
        and(
          eq(rlusdFlow.campaignId, box.id),
          eq(rlusdFlow.direction, 'in'),
          isNotNull(rlusdFlow.closedAt),
          sql`${rlusdFlow.closedAt} >= ${box.createdAt.getTime()}`,
        ),
      )
      .groupBy(rlusdFlow.counterparty),
    ...payoutQueries,
  ]);

  const tx = verifiedReportTx(reports, new Set(paid.flat().map((row) => row.hash.toUpperCase())));

  return tx === null
    ? null
    : { donors: new Set([...fromXrp, ...fromRlusd].map((row) => row.account)).size, tx };
};

type Box = NonNullable<Awaited<ReturnType<typeof findBox>>>;

const findBox = (id: string) =>
  db.query.campaign.findFirst({
    columns: { account: true, createdAt: true, id: true },
    where: eq(campaign.id, id),
  });

// Public data only: the verifier's address, what the ledger confirms about the box (`report`: null while no report is
// verified) and the credential the verifier already issued to the box, if any.
export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const box = await findBox(query.campaign);

  if (!box) {
    return c.json({ error: 'unknown_campaign' }, 404);
  }

  const verifier = verifierAddress(env);

  if (verifier === null) {
    return c.json({ credential: null, report: null, verifier: null });
  }

  const [report, credential] = await Promise.all([
    verify(box),
    readCredential(historyClient(env.XRPL_NETWORK), {
      issuer: verifier,
      kind: 'SENBAZURU',
      subject: box.account,
    }).catch(() => null),
  ]);

  return c.json({
    credential: credential ? { accepted: credential.accepted, link: credential.link } : null,
    report,
    verifier,
  });
});

// True when this request may sign `key`: one request at a time. The reservation outlives the signing for its TTL, so
// asking again before the ledger shows the crane signs nothing; after that, the ledger read above decides, which lets a
// box ask again once the hourly sweep deleted a crane it never accepted (a duplicate would end tecDUPLICATE anyway).
const reserve = (key: string) =>
  claimReservation({
    key,
    keyColumn: serverSigning.key,
    table: serverSigning,
    timestampColumn: serverSigning.startedAt,
    values: (startedAt) => ({ key, startedAt }),
  });

// A `tx` request without api_version is answered in v1: the transaction's fields and `meta` side by side.
const validatedTx = v.object({
  Account: v.string(),
  meta: v.object({ TransactionResult: v.literal('tesSUCCESS') }),
  validated: v.literal(true),
});

// The flow index is the server's own copy; before signing, the payout itself is read from a ledger node again.
const paidOnLedger = async ({ account, hash }: { account: string; hash: string }) => {
  const found = v.safeParse(
    validatedTx,
    await historyClient(env.XRPL_NETWORK)
      .request('tx', { transaction: hash })
      .catch(() => null),
  );

  return found.success && found.output.Account === account;
};

// Only the box's own wallet may ask (signed challenge for `campaign.senbazuru <id>`): the server reads the ledger
// again, signs only when the report is verified, and never twice for one box. The box then immediately accepts with its
// own passkey.
export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  if (env.XRPL_NETWORK !== 'xrpl:testnet') {
    return c.json({ error: 'testnet_only' }, 403);
  }

  const box = await findBox(body.campaign);

  if (!box) {
    return c.json({ error: 'unknown_campaign' }, 404);
  }

  const proven = await provesAccount(
    env.ECO_CHALLENGE_SECRET,
    {
      account: box.account,
      app: ECO_APP,
      challenge: body.challenge,
      consumeChallenge,
      name: proofName('senbazuru', box.id),
      origin: new URL(c.req.url).origin,
      publicKey: body.publicKey,
      signature: body.signature,
    },
    historyClient(env.XRPL_NETWORK),
  );

  if (!proven) {
    return c.json({ error: 'not_box_owner' }, 403);
  }

  const seed = verifierSeed(env);

  if (seed === null) {
    return c.json({ error: 'verifier_not_set_up' }, 503);
  }
  const report = await verify(box);

  if (!report || !(await paidOnLedger({ account: box.account, hash: report.tx }))) {
    return c.json({ error: 'no_verified_report' }, 409);
  }

  const wallet = Wallet.fromSeed(seed);

  try {
    const existing = await readCredential(historyClient(env.XRPL_NETWORK), {
      issuer: wallet.address,
      kind: 'SENBAZURU',
      subject: box.account,
    });

    if (existing) {
      return c.json({ ok: true, report });
    }

    const key = `senbazuru:${box.id}`;

    if (!(await reserve(key))) {
      return c.json({ error: 'crane_busy' }, 409);
    }

    let hash: string;

    try {
      const [result] = await signAndSubmitAll(
        serverClient(env.XRPL_NETWORK),
        [
          senbazuruCreateTx({
            campaignId: box.id,
            report,
            subject: box.account,
            verifier: wallet.address,
          }),
        ],
        { confirmMainnet: false, sign: async (txs) => txs.map((tx) => wallet.sign(tx).tx_blob) },
      );

      hash = result.hash;
    } catch (error) {
      // A timeout after submit may still settle: keep the reservation until the window passes. Anything else frees it.
      if (!(error instanceof ClientError && error.reason === 'timeout')) {
        await db.delete(serverSigning).where(eq(serverSigning.key, key));
      }

      throw error;
    }

    await db.update(serverSigning).set({ hash }).where(eq(serverSigning.key, key));

    return c.json({ hash, ok: true, report });
  } finally {
    wallet.destroy();
  }
});
