import * as v from 'valibot';
import { defineScheduled } from 'void';
import { and, db, eq, isNotNull, isNull } from 'void/db';
import { campaign } from '../db/schema.ts';
import { backfillReleases } from '../src/campaign/release.ts';
import { matchQuake, QUAKE_URL, quakeHistory } from '../src/disaster/quake.ts';
import { fateStream } from '../src/fate/live.ts';
import { fateLive, releaseCampaign } from '../src/fate/server.ts';
import { readCappedJson } from '../src/lib/readCapped.ts';
import { serverClient } from '../src/xrpl/serverClient.ts';

const CACHE_SECONDS = 300;

// The scheduled event's own bindings, not `void/env` (see crons/relief.ts).
const bindings = v.object({
  XRPL_NETWORK: v.optional(v.picklist(['xrpl:mainnet', 'xrpl:testnet']), 'xrpl:testnet'),
  XRPL_VERIFIER_SEED: v.optional(v.string()),
});

// Publishing a fulfillment cannot be undone, so any doubt (API down, unexpected JSON) means waiting for the next run.
const releaseMatched = async (runtimeEnv: Parameters<typeof fateLive.withContext>[0]['env']) => {
  const waiting = await db
    .select({ createdAt: campaign.createdAt, id: campaign.id, prefecture: campaign.prefecture })
    .from(campaign)
    .where(and(eq(campaign.kind, 'SONAE'), isNull(campaign.releasedAt), isNull(campaign.closedAt)));

  if (waiting.length === 0) {
    return;
  }

  const response = await fetch(QUAKE_URL, {
    cf: { cacheEverything: true, cacheTtl: CACHE_SECONDS },
    headers: { 'user-agent': 'xrp.eco (+https://xrp.eco)' },
    signal: AbortSignal.timeout(8000),
  }).catch(() => null);

  if (!response?.ok) {
    return;
  }

  const events = v.safeParse(
    quakeHistory,
    await readCappedJson(response, 512 * 1024).catch(() => null),
  );

  if (!events.success) {
    return;
  }

  // A release is one D1 UPDATE and a live push (no ledger send), so the matched boxes go at once.
  await fateLive.withContext({ env: runtimeEnv, stream: fateStream }, () =>
    Promise.all(
      waiting.flatMap(({ createdAt, id, prefecture }) => {
        const match = prefecture ? matchQuake(events.output, prefecture, createdAt) : null;

        return match ? [releaseCampaign({ id, triggerNote: match.note })] : [];
      }),
    ),
  );
};

export const releaseQuakeBoxes = defineScheduled(async (_controller, runtimeEnv) => {
  const { XRPL_NETWORK, XRPL_VERIFIER_SEED } = v.parse(bindings, runtimeEnv);

  await releaseMatched(runtimeEnv);

  if (!XRPL_VERIFIER_SEED) {
    return;
  }

  // The verifier's ECO_KAIHO credential follows the release, for boxes released just now or by an earlier run whose
  // send failed. Best effort: the release itself is already public.
  const released = await db
    .select({ account: campaign.account, id: campaign.id, note: campaign.triggerNote })
    .from(campaign)
    .where(and(eq(campaign.kind, 'SONAE'), isNotNull(campaign.releasedAt)));

  await backfillReleases(serverClient(XRPL_NETWORK), {
    boxes: released.map((box) => ({ ...box, note: box.note ?? '' })),
    seed: XRPL_VERIFIER_SEED,
  }).catch((error: unknown) => {
    // eslint-disable-next-line no-console -- Workers Logs is where a failed release credential shows
    console.error('release credentials not back-filled', error);
  });
});
