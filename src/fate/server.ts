import { createFateServer, FateRequestError } from '@nkzw/fate/server';
import { createDrizzleSourceAdapter } from '@nkzw/fate/server/drizzle';
import * as v from 'valibot';
import { createVoidFateLive } from 'void-fate/server';
import { and, db, eq, inArray, isNull } from 'void/db';
import { env } from 'void/env';
import { storage } from 'void/storage';
import schema, {
  campaign,
  campaignFields,
  campaignPayee,
  campaignUpdate,
  user as userTable,
} from '../../db/schema.ts';
import { CLOSE_REFUSAL_CODES, closeRefusal } from '../campaign/close.ts';
import { classifyPayout, ledgerTx } from '../campaign/payout.ts';
import { proofName, reportProofName, signedReport } from '../campaign/proofName.ts';
import { issueRelease } from '../campaign/release.ts';
import { pinJsonToIpfs } from '../lib/ipfs.ts';
import { PREFECTURES } from '../lib/prefectures.ts';
import { ECO_APP } from '../xrpl/app.ts';
import { newCondition } from '../xrpl/condition.ts';
import { isTxNotFound } from '../xrpl/failover.ts';
import { classicAddress, hex } from '../xrpl/schemas.ts';
import { historyClient, serverClient } from '../xrpl/serverClient.ts';
import { verifierSeed } from '../xrpl/verifier.ts';
import { GOAL_MAX_DROPS, UPDATE_TX_MAX } from './campaignLimits.ts';
import { consumeChallenge } from './consumeChallenge.ts';
import { createContext, type AppContext } from './context.ts';
import { FATE_REFUSALS } from './refusals.ts';
import { userNameInput } from './userName.ts';
import { campaignDataView, Root, userDataView, type Campaign } from './views.ts';
import { provesAccount } from './walletProof.ts';

type ResolverOptions<Input> = {
  ctx: AppContext;
  input: Input;
  select: Array<string>;
};

const CAMPAIGN_PAGE_MAX = 50;
const DEADLINE_MAX_MS = 3 * 365 * 86_400_000;

// Unknown keys are dropped, so whatever pagination args the client adds cannot widen the query.
const campaignListArgs = v.object({
  after: v.optional(v.pipe(v.string(), v.maxLength(64))),
  first: v.optional(
    v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(CAMPAIGN_PAGE_MAX)),
    24,
  ),
  prefecture: v.optional(v.picklist(PREFECTURES)),
  // The receipt page looks up the campaign a payment belongs to by its two parties.
  accounts: v.optional(v.pipe(v.array(classicAddress), v.minLength(1), v.maxLength(2))),
});

const source = createDrizzleSourceAdapter<AppContext>({
  db,
  nestedPaginationBatching: true,
  schema,
  views: Root,
});

export const fateLive = createVoidFateLive();
export const { live } = fateLive;

const requireUser = (ctx: AppContext) => {
  if (!ctx.sessionUser) {
    throw new FateRequestError('UNAUTHORIZED', FATE_REFUSALS.signedOut);
  }

  return ctx.sessionUser;
};

const requireOwnCampaign = async (ctx: AppContext, id: string) => {
  const user = requireUser(ctx);

  const row = await db.query.campaign.findFirst({
    columns: {
      account: true,
      closedAt: true,
      id: true,
      kind: true,
      ownerId: true,
      releasedAt: true,
    },
    where: eq(campaign.id, id),
  });

  if (!row) {
    throw new FateRequestError('NOT_FOUND', FATE_REFUSALS.campaignMissing);
  }

  if (row.ownerId !== user.id) {
    throw new FateRequestError('FORBIDDEN', FATE_REFUSALS.notOrganizer);
  }

  return row;
};

const resolveCampaign = async (ctx: AppContext, id: string, select: Array<string>) => {
  const resolved = await source.resolveById({
    ctx,
    id,
    input: { select },
    view: campaignDataView,
  });

  if (!resolved) {
    throw new Error('Campaign not found.');
  }

  // SAFETY: `resolveById` resolves campaignDataView with the client's selection; `Campaign` is the Entity type derived from that same view.
  return resolved as Campaign;
};

// Shared by the drill and the quake cron so open campaign pages see the release (and the fulfillment) live.
// Outside a request (the cron) the caller wraps this in `fateLive.withContext`, or the update is dropped. The verifier's
// ECO_KAIHO credential follows separately (`issueRelease`, `backfillReleases`): publishing the fulfillment must not wait
// on the verifier being funded or the ledger being reachable.
export const releaseCampaign = async ({ id, triggerNote }: { id: string; triggerNote: string }) => {
  await db
    .update(campaign)
    .set({ releasedAt: new Date(), triggerNote })
    .where(and(eq(campaign.id, id), isNull(campaign.releasedAt)));
  live.update('Campaign', id, { changed: ['releasedAt', 'triggerNote', 'fulfillment'] });
};

const walletProof = {
  challenge: v.pipe(v.string(), v.minLength(1), v.maxLength(512)),
  publicKey: hex(66, 66),
  signature: hex(2, 200),
};

const closeInput = v.object({ id: v.pipe(v.string(), v.minLength(1)) });

const drillInput = v.object({ id: v.pipe(v.string(), v.minLength(1)), ...walletProof });

const photoHash = v.optional(hex(64, 64));

const campaignInput = v.pipe(
  v.object({
    ...campaignFields.entries,
    ...walletProof,
    account: classicAddress,
    deadline: v.optional(v.pipe(v.number(), v.integer())),
    goalDrops: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(GOAL_MAX_DROPS)),
    ),
    lat: v.optional(v.pipe(v.number(), v.minValue(-90), v.maxValue(90))),
    lng: v.optional(v.pipe(v.number(), v.minValue(-180), v.maxValue(180))),
    photo: photoHash,
    place: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(60))),
    beneficiary: v.optional(v.pipe(v.string(), v.trim(), v.maxLength(300))),
    url: v.optional(
      v.pipe(v.string(), v.trim(), v.maxLength(300), v.url(), v.startsWith('https://')),
    ),
  }),
  v.forward(
    v.partialCheck(
      [['kind'], ['prefecture']],
      (input) => input.kind !== 'SONAE' || Boolean(input.prefecture),
      'Choose the prefecture this fund waits for.',
    ),
    ['prefecture'],
  ),
);

const campaignUpdateInput = v.object({
  ...walletProof,
  body: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(1000)),
  id: v.pipe(v.string(), v.minLength(1)),
  photo: photoHash,
  txHashes: v.pipe(v.array(hex(64, 64)), v.maxLength(UPDATE_TX_MAX)),
});

const payeeInput = v.object({
  ...walletProof,
  address: classicAddress,
  id: v.pipe(v.string(), v.minLength(1)),
  // Empty removes the label.
  label: v.pipe(v.string(), v.trim(), v.maxLength(40)),
});

// ~100 m: enough to find the place, not a doorstep.
const roundCoord = (value: number | undefined) =>
  value === undefined ? null : Math.round(value * 1000) / 1000;

// The passkey wallet signs a one-time challenge; the session alone cannot speak for a campaign's account.
const requireWalletProof = async (
  ctx: AppContext,
  input: { challenge: string; publicKey: string; signature: string },
  { account, name }: { account: string; name: string },
) => {
  const proven = await provesAccount(
    env.ECO_CHALLENGE_SECRET,
    {
      account,
      app: ECO_APP,
      challenge: input.challenge,
      consumeChallenge,
      name,
      origin: ctx.origin,
      publicKey: input.publicKey,
      signature: input.signature,
    },
    historyClient(env.XRPL_NETWORK),
  );

  if (!proven) {
    throw new FateRequestError('BAD_REQUEST', FATE_REFUSALS.walletProof);
  }
};

// Photos are uploaded first (`/api/campaign-photo`, login required); a hash that was never stored is refused.
const requireStoredPhoto = async (hash: string | undefined) => {
  if (hash && !(await storage.head(`photos/${hash.toUpperCase()}`))) {
    throw new FateRequestError('BAD_REQUEST', FATE_REFUSALS.photoMissing);
  }

  return hash ? hash.toUpperCase() : null;
};

// Checks one cited hash on the validated ledger. Only a definite answer rejects (an unknown hash, or a transaction that
// is not a successful payment from the box); an unreadable ledger asks the donor to retry, so a network hiccup never
// looks like a bad hash.
const requirePayout = async ({ box, hash }: { box: string; hash: string }) => {
  let raw: unknown;

  try {
    raw = await historyClient(env.XRPL_NETWORK).request('tx', { transaction: hash });
  } catch (error) {
    if (isTxNotFound(error)) {
      throw new FateRequestError('BAD_REQUEST', `${FATE_REFUSALS.notPayout}:${hash}`);
    }

    throw new FateRequestError('INTERNAL_ERROR', `${FATE_REFUSALS.ledgerUnreadable}:${hash}`);
  }

  const parsed = v.safeParse(ledgerTx, raw);

  if (!parsed.success) {
    throw new FateRequestError('INTERNAL_ERROR', `${FATE_REFUSALS.ledgerUnreadable}:${hash}`);
  }

  const verdict = classifyPayout(parsed.output, box);

  if (verdict === 'pending') {
    throw new FateRequestError('INTERNAL_ERROR', `${FATE_REFUSALS.notValidated}:${hash}`);
  }

  if (verdict === 'not-payout') {
    throw new FateRequestError('BAD_REQUEST', `${FATE_REFUSALS.notPayout}:${hash}`);
  }
};

export const fateServer = createFateServer({
  context: ({ adapterContext, request }) => createContext({ adapterContext, request }),
  lists: {
    campaigns: {
      resolve: async ({ ctx, input, select }: ResolverOptions<{ args?: unknown }>) => {
        const parsed = v.safeParse(campaignListArgs, input.args ?? {});

        if (!parsed.success) {
          throw new FateRequestError('BAD_REQUEST', 'Invalid campaign list arguments.');
        }

        const args = parsed.output;

        const where = and(
          args.prefecture ? eq(campaign.prefecture, args.prefecture) : undefined,
          args.accounts ? inArray(campaign.account, args.accounts) : undefined,
        );

        const nodes = await source.resolveConnection({
          ctx,
          cursor: args.after,
          direction: 'forward',
          extra: where ? { where } : undefined,
          input: { args, select },
          skip: args.after ? 1 : undefined,
          take: args.first + 1,
          view: Root.campaigns,
        });

        const items = nodes.slice(0, args.first).map((node) => ({ cursor: String(node.id), node }));

        return {
          items,
          pagination: {
            hasNext: nodes.length > args.first,
            hasPrevious: Boolean(args.after),
            nextCursor: items.at(-1)?.cursor,
            previousCursor: args.after ? items[0]?.cursor : undefined,
          },
        };
      },
      type: 'Campaign',
    },
  },
  live,
  mutations: {
    'campaign.create': {
      input: campaignInput,
      resolve: async ({
        ctx,
        input,
        select,
      }: ResolverOptions<v.InferOutput<typeof campaignInput>>) => {
        const user = requireUser(ctx);
        await requireWalletProof(ctx, input, { account: input.account, name: proofName('create') });

        const now = Date.now();

        if (
          input.deadline !== undefined &&
          (input.deadline <= now || input.deadline > now + DEADLINE_MAX_MS)
        ) {
          throw new FateRequestError('BAD_REQUEST', FATE_REFUSALS.deadline);
        }

        const photo = await requireStoredPhoto(input.photo);
        const escrow = input.kind === 'SONAE' ? newCondition() : null;
        const located = input.lat !== undefined && input.lng !== undefined;

        const [created] = await db
          .insert(campaign)
          .values({
            account: input.account,
            condition: escrow?.condition ?? null,
            deadline: input.deadline === undefined ? null : new Date(input.deadline),
            description: input.description ?? '',
            fulfillment: escrow?.fulfillment ?? null,
            goalDrops: input.goalDrops ?? null,
            kind: input.kind,
            lat: located ? roundCoord(input.lat) : null,
            lng: located ? roundCoord(input.lng) : null,
            ownerId: user.id,
            photo,
            place: input.place || null,
            prefecture: input.prefecture ?? null,
            beneficiary: input.beneficiary || null,
            title: input.title,
            url: input.url || null,
          })
          // The unique account index decides, so two racing creates for one wallet give one box and one 409.
          .onConflictDoNothing({ target: campaign.account })
          .returning({ id: campaign.id });

        if (!created) {
          throw new FateRequestError('BAD_REQUEST', FATE_REFUSALS.walletHasCampaign, {
            status: 409,
          });
        }

        live.connection('campaigns', {}).prependNode('Campaign', created.id);

        if (input.prefecture) {
          live
            .connection('campaigns', { prefecture: input.prefecture })
            .prependNode('Campaign', created.id);
        }

        return resolveCampaign(ctx, created.id, select);
      },
      type: 'Campaign',
    },
    'campaign.labelPayee': {
      input: payeeInput,
      resolve: async ({
        ctx,
        input,
        select,
      }: ResolverOptions<v.InferOutput<typeof payeeInput>>) => {
        const row = await requireOwnCampaign(ctx, input.id);
        await requireWalletProof(ctx, input, {
          account: row.account,
          name: proofName('labelPayee', input.id),
        });

        await (input.label
          ? db
              .insert(campaignPayee)
              .values({ address: input.address, campaignId: row.id, label: input.label })
              .onConflictDoUpdate({
                set: { label: input.label },
                target: [campaignPayee.campaignId, campaignPayee.address],
              })
          : db
              .delete(campaignPayee)
              .where(
                and(eq(campaignPayee.campaignId, row.id), eq(campaignPayee.address, input.address)),
              ));

        return resolveCampaign(ctx, row.id, select);
      },
      type: 'Campaign',
    },
    'campaign.postUpdate': {
      input: campaignUpdateInput,
      resolve: async ({
        ctx,
        input,
        select,
      }: ResolverOptions<v.InferOutput<typeof campaignUpdateInput>>) => {
        const row = await requireOwnCampaign(ctx, input.id);
        const txHashes = [...new Set(input.txHashes.map((hash) => hash.toUpperCase()))];
        const photo = input.photo?.toUpperCase() ?? null;
        // The name carries a digest of the contents, so the box key signs this report and a signature over another
        // body, payout list or photo fails here.
        await requireWalletProof(ctx, input, {
          account: row.account,
          name: reportProofName(input.id, { body: input.body, photo, txHashes }),
        });
        await Promise.all(txHashes.map((hash) => requirePayout({ box: row.account, hash })));
        await requireStoredPhoto(input.photo);

        const proof = {
          app: ECO_APP,
          challenge: input.challenge,
          origin: ctx.origin,
          publicKey: input.publicKey,
          signature: input.signature,
        };
        // Unpinned (no Pinata key, quota spent, pin failed) the report still posts with its proof in D1, and
        // crons/_reports.ts pins it later.
        const pinned = await pinJsonToIpfs({
          content: signedReport({ body: input.body, campaignId: row.id, photo, proof, txHashes }),
          name: `xrpeco report ${row.id}`,
        });

        const [created] = await db
          .insert(campaignUpdate)
          .values({
            body: input.body,
            campaignId: row.id,
            cid: pinned?.cid ?? null,
            photo,
            proof,
            txHashes,
          })
          .returning({ id: campaignUpdate.id });

        if (created) {
          live
            .connection('Campaign.updates', { id: row.id })
            .prependNode('CampaignUpdate', created.id);
        }

        live.update('Campaign', row.id, { changed: ['updates'] });

        return resolveCampaign(ctx, row.id, select);
      },
      type: 'Campaign',
    },
    'campaign.drill': {
      input: drillInput,
      resolve: async ({
        ctx,
        input,
        select,
      }: ResolverOptions<v.InferOutput<typeof drillInput>>) => {
        if (env.XRPL_NETWORK !== 'xrpl:testnet') {
          throw new FateRequestError('FORBIDDEN', FATE_REFUSALS.testnetOnly);
        }

        const row = await requireOwnCampaign(ctx, input.id);
        // Releasing hands every pledge to the box, so the session alone is not enough: the box's own key signs.
        await requireWalletProof(ctx, input, {
          account: row.account,
          name: proofName('drill', input.id),
        });

        if (row.kind !== 'SONAE') {
          throw new FateRequestError('BAD_REQUEST', FATE_REFUSALS.notFund);
        }

        if (!row.releasedAt) {
          await releaseCampaign({ id: row.id, triggerNote: 'デモ' });

          const seed = verifierSeed(env);

          // After the response: the release is already public. A failed send is picked up by the quake cron's back-fill.
          if (seed) {
            ctx.waitUntil(
              issueRelease(serverClient(env.XRPL_NETWORK), {
                box: row.account,
                campaignId: row.id,
                note: 'デモ',
                seed,
              }).catch((error: unknown) => {
                // eslint-disable-next-line no-console -- Workers Logs is where a failed release credential shows
                console.error('release credential not issued', row.id, error);
              }),
            );
          }
        }

        return resolveCampaign(ctx, row.id, select);
      },
      type: 'Campaign',
    },
    // The ledger decides, not the browser: the box account must hold nothing above its reserve, no RLUSD and no
    // escrow (src/campaign/close.ts). Closing keeps the page and the ledger index and stops the app taking gifts.
    'campaign.close': {
      input: closeInput,
      resolve: async ({
        ctx,
        input,
        select,
      }: ResolverOptions<v.InferOutput<typeof closeInput>>) => {
        const row = await requireOwnCampaign(ctx, input.id);

        if (!row.closedAt) {
          const refusal = await closeRefusal(
            historyClient(env.XRPL_NETWORK),
            row.account,
            env.XRPL_NETWORK,
          );

          if (refusal) {
            // The account page words the reason in the reader's language from this code.
            throw new FateRequestError('BAD_REQUEST', CLOSE_REFUSAL_CODES[refusal]);
          }

          await db
            .update(campaign)
            .set({ closedAt: new Date() })
            .where(and(eq(campaign.id, row.id), isNull(campaign.closedAt)));
          live.update('Campaign', row.id, { changed: ['closedAt'] });
        }

        return resolveCampaign(ctx, row.id, select);
      },
      type: 'Campaign',
    },
    'user.update': {
      input: userNameInput,
      resolve: async ({
        ctx,
        input,
        select,
      }: ResolverOptions<v.InferOutput<typeof userNameInput>>) => {
        const user = requireUser(ctx);

        await db
          .update(userTable)
          .set({ name: input.name, updatedAt: new Date() })
          .where(eq(userTable.id, user.id));

        const updated = await source.resolveById({
          ctx,
          id: user.id,
          input: { select },
          view: userDataView,
        });

        if (!updated) {
          throw new Error('User not found.');
        }

        return updated;
      },
      type: 'User',
    },
  },
  queries: {
    viewer: {
      resolve: ({ ctx, select }: Omit<ResolverOptions<unknown>, 'input'>) =>
        ctx.sessionUser
          ? source.resolveById({
              ctx,
              id: ctx.sessionUser.id,
              input: { select },
              view: Root.viewer,
            })
          : null,
      type: 'User',
    },
  },
  roots: Root,
  sources: source,
});

export * from './views.ts';
// The generated client (.fate/client.generated.ts) imports every entity by its fate type name. App code keeps
// `RlusdFlowEntity`, because `RlusdFlow` already names the parsed ledger flow (src/xrpl/rlusd.ts).
export type { RlusdFlowEntity as RlusdFlow } from './views.ts';
