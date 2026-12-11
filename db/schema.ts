import { relations } from 'drizzle-orm';
import * as v from 'valibot';
import { createInsertSchema } from 'void/drizzle-valibot';
import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'void/schema-d1';
import {
  accountTable as account,
  passkeyTable as passkey,
  sessionTable as session,
  userTable as user,
  verificationTable as verification,
} from '../.void/better-auth-schema.ts';
import type { ReportProof } from '../src/campaign/proofName.ts';
import { RESIDENCE_METHODS } from '../src/identity/residence.ts';
import { PREFECTURES } from '../src/lib/prefectures.ts';
import { NEWS_KINDS, type Severity } from '../src/news/feeds.ts';
import { POST_KINDS, POST_VERDICTS } from '../src/social/post.ts';
import { ANPI_STATUSES } from '../src/xrpl/anpi.ts';

const idColumn = () =>
  text()
    .notNull()
    .$defaultFn(() => crypto.randomUUID());

// Better Auth's tables are declared once, in auth.ts; Void writes them to .void/better-auth-schema.ts. Re-exported so
// queries, relations and drizzle-kit see the same definitions.
export { account, passkey, session, user, verification };

export const campaignKinds = ['RELIEF', 'SONAE'] as const;

export const flowDirections = ['in', 'out'] as const;
export type FlowDirection = (typeof flowDirections)[number];

export const campaign = sqliteTable(
  'campaign',
  {
    account: text().notNull(),
    condition: text(),
    // When the organizer closed the box (src/fate/server.ts `campaign.close`): its page and ledger index stay, the
    // app takes no new gifts for it, and the organizer may then delete their account.
    closedAt: integer({ mode: 'timestamp_ms' }),
    createdAt: integer({ mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    deadline: integer({ mode: 'timestamp_ms' }),
    description: text().notNull().default(''),
    fulfillment: text(),
    goalDrops: integer(),
    id: idColumn().primaryKey(),
    // Invariants enforced by triggers (`campaign_kind_check_insert`, `campaign_kind_check_update` in
    // 20261207024128_campaign_kind_constraints.sql): SONAE requires both `condition` and `fulfillment`; RELIEF forbids
    // `condition`, `fulfillment`, `releasedAt`, and `triggerNote`. Triggers avoid rebuilding `campaign` (whose DROP on
    // D1 would cascade-delete child tables).
    kind: text({ enum: campaignKinds }).notNull(),
    // Rounded to 3 decimals (about 100 m) before it is stored.
    lat: real(),
    lng: real(),
    // The cascade never runs: the `user_keeps_boxes` trigger (20261128085347_icy_warpath.sql) refuses to delete a
    // user who still owns a box. Drizzle does not know the trigger, so a migration that rebuilds `user` drops it
    // silently; recreate it in that migration.
    ownerId: text()
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    // SHA-256 (upper-case hex) of the cover photo in R2 under `photos/<hash>`.
    photo: text(),
    place: text(),
    prefecture: text({ enum: PREFECTURES }),
    beneficiary: text(),
    releasedAt: integer({ mode: 'timestamp_ms' }),
    title: text().notNull(),
    triggerNote: text(),
    url: text(),
  },
  (table) => [
    uniqueIndex('campaign_account_unique').on(table.account),
    index('campaign_ownerId_idx').on(table.ownerId),
    // The newest-first campaign list and the xrp-ledger.toml read in this order.
    index('campaign_createdAt_idx').on(table.createdAt),
    // /api/disaster and the quake cron look up a prefecture's disaster funds.
    index('campaign_prefecture_kind_idx').on(table.prefecture, table.kind),
    // Deleting a post checks whether any row still holds its photo (routes/api/posts.ts).
    index('campaign_photo_idx').on(table.photo),
    // crons/_quake.ts polls unreleased SONAE funds.
    index('campaign_kind_releasedAt_idx').on(table.kind, table.releasedAt),
  ],
);

// The organizer-facing fields of a campaign; the rest comes from the wallet proof and the server.
export const campaignFields = v.pick(
  createInsertSchema(campaign, {
    description: (schema) => v.pipe(schema, v.trim(), v.maxLength(1000)),
    title: (schema) => v.pipe(schema, v.trim(), v.minLength(1), v.maxLength(60)),
  }),
  ['description', 'kind', 'prefecture', 'title'],
);

// Spending reports: the organizer's note, citing the outgoing transactions it explains.
export const campaignUpdate = sqliteTable(
  'campaign_update',
  {
    body: text().notNull(),
    campaignId: text()
      .notNull()
      .references(() => campaign.id, { onDelete: 'cascade' }),
    // The IPFS CID of the report with the box key's signature over its contents; null until it is pinned.
    cid: text(),
    createdAt: integer({ mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    id: idColumn().primaryKey(),
    photo: text(),
    // The box key's signature over the contents, kept here so a reader can check it and crons/_reports.ts can pin a
    // report whose first pin failed. Null on reports posted before it was kept.
    proof: text({ mode: 'json' }).$type<ReportProof>(),
    txHashes: text({ mode: 'json' }).$type<Array<string>>().notNull().default([]),
  },
  (table) => [
    index('campaign_update_campaign_createdAt_idx').on(table.campaignId, table.createdAt),
    index('campaign_update_photo_idx').on(table.photo),
  ],
);

// One row per transaction the server signs with its own keys (an ECO_SENBAZURU credential to a box),
// taken before signing so two requests cannot sign the same thing at once. `hash` is set once the ledger has it; a row
// without one older than the reservation window may be taken over (the earlier attempt failed or timed out).
export const serverSigning = sqliteTable('server_signing', {
  hash: text(),
  key: text().primaryKey(),
  startedAt: integer({ mode: 'timestamp_ms' }).notNull(),
});

// The organizer's name for an address the campaign pays out to.
export const campaignPayee = sqliteTable(
  'campaign_payee',
  {
    address: text().notNull(),
    campaignId: text()
      .notNull()
      .references(() => campaign.id, { onDelete: 'cascade' }),
    label: text().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.campaignId, table.address] }),
    index('campaign_payee_address_idx').on(table.address),
  ],
);

export const anpi = sqliteTable('anpi', {
  address: text().primaryKey(),
  /** Unix seconds, as in the signed message (like post.at, post_report.at, public_author.at, and deletion.at). */
  at: integer().notNull(),
  message: text().notNull(),
  note: text().notNull(),
  publicKey: text().notNull(),
  signature: text().notNull(),
  status: text({ enum: ANPI_STATUSES }).notNull(),
});

// One testnet drip per address, ever. The row is written before paying, so two requests cannot both pay.
// `client` is a salted hash of the requester's IP: enough to count requests per network, not to recover it.
export const faucetGrant = sqliteTable(
  'faucet_grant',
  {
    address: text().primaryKey(),
    client: text(),
    grantedAt: integer({ mode: 'timestamp_ms' }).notNull(),
    // Null only while the drip is in flight: a failed one deletes its row, and a paid one sets the hash.
    hash: text(),
  },
  (table) => [
    index('faucet_grant_at_idx').on(table.grantedAt),
    index('faucet_grant_client_idx').on(table.client, table.grantedAt),
  ],
);

export const post = sqliteTable(
  'post',
  {
    address: text().notNull(),
    /** Unix seconds, as in the signed message (the rest of the table counts milliseconds). */
    at: integer().notNull(),
    body: text().notNull(),
    createdAt: integer({ mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date()),
    id: text().primaryKey(),
    kind: text({ enum: POST_KINDS }).notNull(),
    lat: real(),
    lng: real(),
    message: text().notNull(),
    // SHA-256 (upper-case hex) of the photo; the bytes live in R2 under `photos/<hash>`.
    photo: text(),
    prefecture: text({ enum: PREFECTURES }),
    publicKey: text().notNull(),
    signature: text().notNull(),
  },
  (table) => [
    index('post_at_idx').on(table.at),
    index('post_address_idx').on(table.address),
    index('post_prefecture_at_idx').on(table.prefecture, table.at),
    index('post_photo_idx').on(table.photo),
    index('post_kind_at_idx').on(table.kind, table.at),
    index('post_lat_lng_idx').on(table.lat, table.lng),
  ],
);

// One wallet, one report per post (src/social/report.ts). Reports never hide or delete a post: they raise its trust
// level in the open until staff decide (`postReview`).
export const postReport = sqliteTable(
  'post_report',
  {
    /** Unix seconds, as in the signed message. */
    at: integer().notNull(),
    postId: text()
      .notNull()
      .references(() => post.id, { onDelete: 'cascade' }),
    reporter: text().notNull(),
  },
  (table) => [primaryKey({ columns: [table.postId, table.reporter] })],
);

// A staff decision on a reported post. `dismissed` stops reports raising its trust level; `confirmed` flags it.
export const postReview = sqliteTable('post_review', {
  postId: text()
    .primaryKey()
    .references(() => post.id, { onDelete: 'cascade' }),
  reviewedAt: integer({ mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date()),
  reviewerId: text().notNull(),
  verdict: text({ enum: POST_VERDICTS }).notNull(),
});

// One row per staff role change made on /admin (src/user/staffRoles.ts), written in the same batch as the change and
// never updated or deleted. No foreign keys: the record outlives a deleted account and keeps only its opaque id.
export const roleChange = sqliteTable('role_change', {
  actorId: text().notNull(),
  after: text().notNull(),
  at: integer({ mode: 'timestamp_ms' }).notNull(),
  before: text().notNull(),
  id: text().primaryKey(),
  targetId: text().notNull(),
});

// An author's signed choice to show their posts together on /board/author/<address> (src/social/author.ts). Private
// unless the newest choice says public. `at` is the signed time: an older signed choice never overrides a newer one.
export const publicAuthor = sqliteTable('public_author', {
  address: text().primaryKey(),
  /** Unix seconds, as in the signed message. */
  at: integer().notNull(),
  public: integer({ mode: 'boolean' }).notNull(),
});

// Login challenges already spent, so a signed proof cannot be replayed within its five-minute validity.
export const usedChallenge = sqliteTable(
  'used_challenge',
  {
    expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
    nonce: text().primaryKey(),
  },
  (table) => [index('used_challenge_expires_idx').on(table.expiresAt)],
);

/**
 * The mock resident register's own record (src/demo/authority.ts), not xrpeco's: in production it lives with the
 * municipality, and no product code reads it. One wallet per person: `person` is a keyed hash of name and birth date,
 * never the details themselves; a second wallet for the same person replaces the first, whose credential is deleted.
 * `pendingUntil` is set while the register submits, so two requests for one person cannot both issue.
 */
export const registerBinding = sqliteTable(
  'register_binding',
  {
    address: text().notNull(),
    issuedAt: integer({ mode: 'timestamp_ms' }).notNull(),
    /** Keyed hash of the JPKI certificate serial, so a revoked certificate (a move) ends the credential. */
    evidence: text(),
    method: text({ enum: RESIDENCE_METHODS }).notNull(),
    municipality: text().notNull(),
    pendingUntil: integer({ mode: 'timestamp_ms' }),
    person: text().primaryKey(),
  },
  // Looked up by wallet when a credential is revoked or replaced (crons/_residence.ts, routes/api/authority.ts).
  (table) => [index('register_binding_address_idx').on(table.address)],
);

// Server-side index of each campaign account's validated XRP flows, built by crons/ledger.ts (docs/architecture.md).
// Drops are stored as integers: exact up to 2^53 drops (9 billion XRP), far above any one box.
export const ledgerFlow = sqliteTable(
  'ledger_flow',
  {
    campaignId: text()
      .notNull()
      .references(() => campaign.id, { onDelete: 'cascade' }),
    counterparty: text().notNull(),
    // Close time in ms; null when the server gave none (such rows never count as gifts).
    closedAt: integer(),
    direction: text({ enum: flowDirections }).notNull(),
    drops: integer().notNull(),
    hash: text().notNull(),
    // `<campaignId>:<hash>`, plus `:<n>` for a transaction's later flows (see flowRows): one transaction may move
    // money between two boxes.
    id: text().primaryKey(),
    ledger: integer().notNull(),
    message: text(),
  },
  (table) => [
    index('ledger_flow_campaign_ledger_idx').on(table.campaignId, table.ledger, table.id),
    index('ledger_flow_counterparty_dir_idx').on(table.counterparty, table.direction),
  ],
);

// The RLUSD gifts and payouts of a campaign account, kept apart from ledger_flow so that every reader of ledger_flow
// keeps reading drops of XRP. `micro` is millionths of RLUSD (src/xrpl/rlusd.ts); `id` is `${campaignId}:${hash}:rlusd`.
export const rlusdFlow = sqliteTable(
  'rlusd_flow',
  {
    campaignId: text()
      .notNull()
      .references(() => campaign.id, { onDelete: 'cascade' }),
    counterparty: text().notNull(),
    // Close time in ms; null when the server gave none (such rows never count as gifts).
    closedAt: integer(),
    direction: text({ enum: flowDirections }).notNull(),
    hash: text().notNull(),
    id: text().primaryKey(),
    ledger: integer().notNull(),
    message: text(),
    micro: integer().notNull(),
  },
  (table) => [index('rlusd_flow_campaign_ledger_idx').on(table.campaignId, table.ledger, table.id)],
);

// One row per indexed campaign: how far the index has read and the totals the cards show.
export const campaignLedger = sqliteTable('campaign_ledger', {
  averageDrops: integer().notNull().default(0),
  balanceDrops: integer().notNull().default(0),
  /** Unix ms */
  checkedAt: integer().notNull(),
  donors: integer().notNull().default(0),
  gifts: integer().notNull().default(0),
  id: text()
    .primaryKey()
    .references(() => campaign.id, { onDelete: 'cascade' }),
  // Every validated transaction up to and including this ledger is in ledger_flow; 0 = not read yet.
  indexedLedger: integer().notNull().default(0),
  // When the indexer last found the account changed (Unix ms); a box quiet for an hour is read every 10 minutes, not each tick.
  changedAt: integer(),
  /** Unix ms */
  lastGiftAt: integer(),
  // The account's PreviousTxnID when last read: unchanged means nothing new to page through.
  lastTx: text(),
  medianDrops: integer().notNull().default(0),
  paidOutDrops: integer().notNull().default(0),
  receivedDrops: integer().notNull().default(0),
  // RLUSD gifts since the box opened, and what they add up to in millionths (rlusd_flow); never added to the XRP totals.
  rlusdGifts: integer().notNull().default(0),
  rlusdMicro: integer().notNull().default(0),
});

// Official alerts ingested by crons/_news.ts (docs/architecture.md). `id` is the source's own id, so re-reads upsert.
export const news = sqliteTable(
  'news',
  {
    id: text().primaryKey(),
    kind: text({ enum: NEWS_KINDS }).notNull(),
    // When a push went out for this item (Unix ms); null = never.
    notifiedAt: integer(),
    // `|熊本県|大分県|`, or '' for the whole country (src/news/feeds.ts).
    prefectures: text().notNull(),
    /** Unix ms */
    publishedAt: integer().notNull(),
    // 0 lifted (stored, never listed), 1 info, 2 warning, 3 critical (pushed).
    severity: integer().$type<Severity>().notNull(),
    summary: text().notNull(),
    title: text().notNull(),
    url: text().notNull(),
  },
  (table) => [index('news_publishedAt_idx').on(table.publishedAt)],
);

// Web Push subscriptions; no account. `prefectures` as in `news`, '' = the whole country. `alerts` is whether the
// device takes alerts and account notices at all: a device that only turned on the monthly reminder has it false.
// `accounts` holds the public addresses the subscriber chose to give ('|r1|r2|', '' = none): notices about one
// account reach only them. `remindDay` (1-28, JST; null = off) with `remindBoxes` ('|id|id|') and `remindAmount`
// (XRP) is the monthly give reminder: a push that opens those relief boxes with that amount. It sends no money.
export const pushSubscription = sqliteTable(
  'push_subscription',
  {
    accounts: text().notNull().default(''),
    alerts: integer({ mode: 'boolean' }).notNull().default(true),
    auth: text().notNull(),
    /** Unix ms */
    createdAt: integer().notNull(),
    endpoint: text().primaryKey(),
    p256dh: text().notNull(),
    prefectures: text().notNull(),
    remindAmount: text().notNull().default(''),
    remindBoxes: text().notNull().default(''),
    remindDay: integer(),
  },
  // The reminder cron pages through one day's subscribers by endpoint; account-scoped pushes walk earliest-first (src/news/push.ts).
  (table) => [
    index('push_subscription_remind_idx').on(table.remindDay, table.endpoint),
    index('push_subscription_createdAt_endpoint_idx').on(table.createdAt, table.endpoint),
  ],
);

// HTTP validators per feed polled by crons/_news.ts. Written only when a feed changes, so `checkedAt` (ms) is the
// last time a changed copy was read: a storm writes up to one per 5-minute run for extra.xml.
export const newsFeed = sqliteTable('news_feed', {
  checkedAt: integer().notNull(),
  etag: text(),
  lastModified: text(),
  url: text().primaryKey(),
});

export const userRelations = relations(user, ({ many }) => ({
  accounts: many(account),
  campaigns: many(campaign),
  sessions: many(session),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const campaignRelations = relations(campaign, ({ many, one }) => ({
  flows: many(ledgerFlow),
  rlusdFlows: many(rlusdFlow),
  ledger: one(campaignLedger),
  owner: one(user, {
    fields: [campaign.ownerId],
    references: [user.id],
  }),
  updates: many(campaignUpdate),
}));

export const campaignUpdateRelations = relations(campaignUpdate, ({ one }) => ({
  campaign: one(campaign, { fields: [campaignUpdate.campaignId], references: [campaign.id] }),
}));

export const ledgerFlowRelations = relations(ledgerFlow, ({ one }) => ({
  campaign: one(campaign, { fields: [ledgerFlow.campaignId], references: [campaign.id] }),
}));

export const rlusdFlowRelations = relations(rlusdFlow, ({ one }) => ({
  campaign: one(campaign, { fields: [rlusdFlow.campaignId], references: [campaign.id] }),
}));

export const campaignLedgerRelations = relations(campaignLedger, ({ one }) => ({
  campaign: one(campaign, { fields: [campaignLedger.id], references: [campaign.id] }),
}));

export type UserRow = typeof user.$inferSelect;

export type CampaignRow = typeof campaign.$inferSelect;

export type CampaignKind = (typeof campaignKinds)[number];

export type CampaignUpdateRow = typeof campaignUpdate.$inferSelect;

export type LedgerFlowRow = typeof ledgerFlow.$inferSelect;

export type RlusdFlowRow = typeof rlusdFlow.$inferSelect;

export type CampaignLedgerRow = typeof campaignLedger.$inferSelect;

// A signed deletion's tombstone (src/social/deletion.ts): `key` is a salted hash, never the deleted name or address.
// Reports and posts signed at or before `at` are refused, so a carried copy cannot bring the item back.
export const deletion = sqliteTable('deletion', {
  /** Unix seconds, as in the signed message. */
  at: integer().notNull(),
  key: text().primaryKey(),
});

// A sponsor escrow opens once, for one donor's gifts (src/match/match.ts), and each gift opens at most one escrow.
// Both rows are written in one batch before the fulfillment leaves the server, so two requests can never match the
// same gift twice or reuse an escrow.
export const matchEscrow = sqliteTable(
  'match_escrow',
  {
    campaign: text()
      .notNull()
      .references(() => campaign.id, { onDelete: 'cascade' }),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    /** `owner:sequence` of the sponsor's escrow. */
    escrow: text().primaryKey(),
  },
  (table) => [index('match_escrow_campaign_idx').on(table.campaign)],
);

export const matchRelease = sqliteTable(
  'match_release',
  {
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    // Not a child of `match_escrow`: a stale claim is deleted to free the escrow, and the record that its gifts were
    // spent must outlive it (the first holder may still hold a fulfillment that finishes the escrow).
    escrow: text().notNull(),
    gift: text().primaryKey(),
  },
  (table) => [index('match_release_escrow_idx').on(table.escrow)],
);

/**
 * An exclusive short-lived lock for relief and staff actions (src/relief/reservation.ts): resident grant setup (keyed
 * by govIdHash), proxy/cancel slots, ESCROW_SLOT, ORACLE_SLOT, `cosign:<account>`, and demo refill/seed slots.
 */
export const reliefReservation = sqliteTable('relief_reservation', {
  createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
  key: text().primaryKey(),
});

/**
 * The damage oracle's attestation, one row per event (src/relief/oracleRun.ts). Inserted once, first writer wins
 * (`ON CONFLICT DO NOTHING`), and never rewritten: every grant memo made after it carries `sha256` (`orc`), and the
 * ledger keeps those memos as they are. `anchor` (the first grant escrow whose memo carried the hash) and `ipfs` are
 * each set once, only while null.
 */
export const reliefOracle = sqliteTable('relief_oracle', {
  anchor: text(),
  /** The exact text `sha256` covers: serve it as stored, never re-serialized. */
  attestation: text().notNull(),
  createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
  event: text().primaryKey(),
  ipfs: text(),
  sha256: text().notNull(),
});

/**
 * An issuer transaction waiting for its second signature (src/relief/cosign.ts): once the issuer has a SignerList,
 * no single key can issue a credential. `txJson` is fixed when the first signer signs and never changes;
 * `txHash` is the hash of its signing fields, so every signature is bound to exactly that transaction.
 */
export const reliefCosign = sqliteTable(
  'relief_cosign',
  {
    account: text().notNull(),
    /** Staff user whose approval added the latest signature; null while only the server's first one is there. */
    approvedBy: text(),
    createdAt: integer({ mode: 'timestamp_ms' }).notNull(),
    /** Staff user who asked for it; the server's key signed for them. */
    createdBy: text().notNull(),
    expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
    /** What to finish once it is on the ledger: the household whose credential this is, and its proxy if any. */
    householdId: text().notNull(),
    id: text().primaryKey(),
    proxy: text(),
    /** JSON array of `Signers` entries collected so far. */
    signers: text().notNull(),
    /** The hash of the transaction that did what the request asked; null while it waits or after it failed. */
    submittedHash: text(),
    txHash: text().notNull(),
    txJson: text().notNull(),
  },
  (table) => [index('relief_cosign_account_idx').on(table.account)],
);

export const STAFF_ACTIONS = ['code', 'escrow', 'residence', 'revoke_proxy', 'topup'] as const;

/**
 * Which staff member ran a relief action that signs with a server-held key or hands out a claim code
 * (src/relief/staffLog.ts); credential issues are recorded on their co-sign request instead (relief_cosign). Written
 * after the ledger answered (a failed write is logged, not answered as an error), except `code`, which is written
 * before the code is handed out. Never updated or deleted. `subject` is the household id, the escrow's create hash, or
 * the account the action was for. No foreign keys: the record outlives the account.
 */
export const staffAction = sqliteTable('staff_action', {
  action: text({ enum: STAFF_ACTIONS }).notNull(),
  actorId: text().notNull(),
  at: integer({ mode: 'timestamp_ms' }).notNull(),
  hashes: text({ mode: 'json' }).$type<Array<string>>().notNull(),
  id: text().primaryKey(),
  subject: text().notNull(),
});

// Durable invoice + replay store for x402 and MPP challenges across Workers isolates (replaces in-memory Map).
export const paymentInvoice = sqliteTable(
  'payment_invoice',
  {
    claimedUntil: integer({ mode: 'timestamp_ms' }),
    consumedAt: integer({ mode: 'timestamp_ms' }),
    expiresAt: integer({ mode: 'timestamp_ms' }).notNull(),
    id: text().primaryKey(),
    requirements: text().notNull(),
  },
  (table) => [index('payment_invoice_expiresAt_idx').on(table.expiresAt)],
);

// Authoritative high-water mark per (network, channelId) for MPP session (Payment Channel) cumulative vouchers.
// `cumulativeDrops` is stored as a decimal string and compared as 64-bit integer in SQL so JS never loses BigInt precision.
export const paymentChannelMark = sqliteTable(
  'payment_channel_mark',
  {
    channelId: text().notNull(),
    cumulativeDrops: text().notNull(),
    finalizedAt: integer({ mode: 'timestamp_ms' }),
    network: text().notNull(),
    updatedAt: integer({ mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [primaryKey({ columns: [table.network, table.channelId] })],
);

const schema = {
  account,
  passkey,
  accountRelations,
  anpi,
  faucetGrant,
  deletion,
  matchEscrow,
  matchRelease,
  reliefCosign,
  paymentChannelMark,
  paymentInvoice,
  reliefOracle,
  reliefReservation,
  staffAction,
  post,
  postReport,
  postReview,
  roleChange,
  publicAuthor,
  registerBinding,
  usedChallenge,
  campaign,
  campaignPayee,
  campaignLedger,
  campaignLedgerRelations,
  campaignUpdate,
  campaignUpdateRelations,
  ledgerFlow,
  rlusdFlow,
  ledgerFlowRelations,
  rlusdFlowRelations,
  news,
  newsFeed,
  pushSubscription,
  serverSigning,
  campaignRelations,
  session,
  sessionRelations,
  user,
  userRelations,
  verification,
} as const;

export default schema;
