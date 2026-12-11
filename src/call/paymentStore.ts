import * as v from 'valibot';
import { and, db, eq, isNull, lt, or, sql } from 'void/db';
import type { InvoiceStore, PaymentRequirements } from 'xrp-dev/x402';
import { paymentChannelMark, paymentInvoice } from '../../db/schema.ts';
import { dropsString } from './paymentChannelState.ts';

const storedRequirementsSchema = v.array(
  v.object({
    amount: v.string(),
    asset: v.string(),
    extra: v.optional(v.nullable(v.record(v.string(), v.unknown()))),
    maxTimeoutSeconds: v.number(),
    network: v.string(),
    payTo: v.string(),
    scheme: v.string(),
  }),
);

/**
 * D1-backed x402 InvoiceStore with atomic CAS `claim` so a paid retry reaching another Workers isolate still finds its
 * invoice and two concurrent isolates cannot settle the same invoice twice.
 */
export const d1InvoiceStore = (now: () => number = () => Date.now()): InvoiceStore => ({
  claim: async (invoiceId, { ttlSeconds }) => {
    const current = now();
    const claimedUntil = current + Math.max(1, ttlSeconds) * 1000;
    const rows = await db.all<{ id: string }>(
      sql`UPDATE payment_invoice
        SET claimedUntil = ${claimedUntil}
        WHERE id = ${invoiceId}
          AND consumedAt IS NULL
          AND expiresAt > ${current}
          AND (claimedUntil IS NULL OR claimedUntil <= ${current})
        RETURNING id`,
    );

    return rows.length > 0;
  },
  consume: async (invoiceId) => {
    const current = now();
    await db
      .update(paymentInvoice)
      .set({ claimedUntil: null, consumedAt: new Date(current) })
      .where(eq(paymentInvoice.id, invoiceId));
  },
  get: async (invoiceId) => {
    const current = now();
    const row = await db.query.paymentInvoice.findFirst({
      columns: { consumedAt: true, expiresAt: true, requirements: true },
      where: eq(paymentInvoice.id, invoiceId),
    });

    if (!row || row.consumedAt !== null || row.expiresAt.getTime() <= current) {
      return undefined;
    }

    try {
      const parsed = v.safeParse(storedRequirementsSchema, JSON.parse(row.requirements));

      return parsed.success ? (parsed.output as Array<PaymentRequirements>) : undefined;
    } catch {
      return undefined;
    }
  },
  put: async (invoiceId, reqs, { ttlSeconds }) => {
    const expiresAt = new Date(now() + Math.max(1, ttlSeconds) * 1000);
    await db
      .insert(paymentInvoice)
      .values({
        claimedUntil: null,
        consumedAt: null,
        expiresAt,
        id: invoiceId,
        requirements: JSON.stringify(reqs),
      })
      .onConflictDoUpdate({
        set: {
          claimedUntil: null,
          consumedAt: null,
          expiresAt,
          requirements: JSON.stringify(reqs),
        },
        target: paymentInvoice.id,
      });
  },
  release: async (invoiceId) => {
    await db
      .update(paymentInvoice)
      .set({ claimedUntil: null })
      .where(and(eq(paymentInvoice.id, invoiceId), isNull(paymentInvoice.consumedAt)));
  },
});

export type ChannelMarkOutcome =
  | { ok: true; previousDrops: bigint }
  | { ok: false; reason: 'finalized' | 'insufficient' | 'replay'; previousDrops: bigint };

export type ChannelMarkState = {
  cumulativeDrops: bigint;
  finalized: boolean;
};

/**
 * Authoritative replay + high-water mark store for MPP `xrpl` charge and session intents.
 * Every key is namespaced by `network` so testnet and mainnet hashes/channels can never collide.
 */
export type MppStore = {
  advanceChannelMark: (params: {
    channelId: string;
    cumulativeDrops: bigint;
    minIncrementDrops: bigint;
    network: string;
  }) => Promise<ChannelMarkOutcome>;
  claimReplay: (network: string, key: string, ttlMs: number) => Promise<boolean>;
  finalizeChannel: (network: string, channelId: string) => Promise<boolean>;
  readChannelMark: (network: string, channelId: string) => Promise<ChannelMarkState | null>;
  releaseReplay: (network: string, key: string) => Promise<void>;
};

const replayId = (network: string, key: string) => `mpp:${network}:${key}`;

export const d1MppStore = (now: () => number = () => Date.now()): MppStore => ({
  advanceChannelMark: async ({ channelId, cumulativeDrops, minIncrementDrops, network }) => {
    const id = channelId.toUpperCase();
    const current = now();
    const prior = await db.query.paymentChannelMark.findFirst({
      columns: { cumulativeDrops: true, finalizedAt: true },
      where: and(eq(paymentChannelMark.network, network), eq(paymentChannelMark.channelId, id)),
    });

    if (prior?.finalizedAt !== null && prior !== undefined) {
      return {
        ok: false,
        previousDrops: BigInt(prior.cumulativeDrops),
        reason: 'finalized',
      };
    }

    const previousDrops = prior ? BigInt(prior.cumulativeDrops) : 0n;

    if (cumulativeDrops <= previousDrops) {
      return { ok: false, previousDrops, reason: 'replay' };
    }

    if (cumulativeDrops - previousDrops < minIncrementDrops) {
      return { ok: false, previousDrops, reason: 'insufficient' };
    }

    // Validate against XRPL's 10^17 drop supply so SQLite's signed 64-bit `CAST(... AS INTEGER)` can never saturate.
    const cumulativeText = dropsString(cumulativeDrops);
    const minIncText = dropsString(minIncrementDrops);

    // Atomic CAS: concurrent vouchers cannot both advance the same mark or bypass the minimum increment.
    const updated = await db.all<{ channelId: string }>(
      sql`INSERT INTO payment_channel_mark (network, channelId, cumulativeDrops, finalizedAt, updatedAt)
        VALUES (${network}, ${id}, ${cumulativeText}, NULL, ${current})
        ON CONFLICT (network, channelId) DO UPDATE
        SET cumulativeDrops = excluded.cumulativeDrops,
            updatedAt = excluded.updatedAt
        WHERE payment_channel_mark.finalizedAt IS NULL
          AND CAST(excluded.cumulativeDrops AS INTEGER) > CAST(payment_channel_mark.cumulativeDrops AS INTEGER)
          AND (CAST(excluded.cumulativeDrops AS INTEGER) - CAST(payment_channel_mark.cumulativeDrops AS INTEGER)) >= CAST(${minIncText} AS INTEGER)
        RETURNING channelId`,
    );

    if (updated.length > 0) {
      return { ok: true, previousDrops };
    }

    const latest = await db.query.paymentChannelMark.findFirst({
      columns: { cumulativeDrops: true, finalizedAt: true },
      where: and(eq(paymentChannelMark.network, network), eq(paymentChannelMark.channelId, id)),
    });
    const latestDrops = latest ? BigInt(latest.cumulativeDrops) : 0n;

    if (latest?.finalizedAt !== null && latest !== undefined) {
      return { ok: false, previousDrops: latestDrops, reason: 'finalized' };
    }

    return {
      ok: false,
      previousDrops: latestDrops,
      reason: cumulativeDrops <= latestDrops ? 'replay' : 'insufficient',
    };
  },
  claimReplay: async (network, key, ttlMs) => {
    const current = now();
    const id = replayId(network, key);
    const expiresAt = current + Math.max(1000, ttlMs);
    const rows = await db.all<{ id: string }>(
      sql`INSERT OR IGNORE INTO payment_invoice (id, requirements, expiresAt, claimedUntil, consumedAt)
        VALUES (${id}, '[]', ${expiresAt}, NULL, ${current})
        RETURNING id`,
    );

    return rows.length > 0;
  },
  finalizeChannel: async (network, channelId) => {
    const id = channelId.toUpperCase();
    const current = now();
    const rows = await db.all<{ channelId: string }>(
      sql`INSERT INTO payment_channel_mark (network, channelId, cumulativeDrops, finalizedAt, updatedAt)
        VALUES (${network}, ${id}, '0', ${current}, ${current})
        ON CONFLICT (network, channelId) DO UPDATE
        SET finalizedAt = excluded.finalizedAt,
            updatedAt = excluded.updatedAt
        WHERE payment_channel_mark.finalizedAt IS NULL
        RETURNING channelId`,
    );

    return rows.length > 0;
  },
  readChannelMark: async (network, channelId) => {
    const row = await db.query.paymentChannelMark.findFirst({
      columns: { cumulativeDrops: true, finalizedAt: true },
      where: and(
        eq(paymentChannelMark.network, network),
        eq(paymentChannelMark.channelId, channelId.toUpperCase()),
      ),
    });

    return row
      ? { cumulativeDrops: BigInt(row.cumulativeDrops), finalized: row.finalizedAt !== null }
      : null;
  },
  releaseReplay: async (network, key) => {
    await db.delete(paymentInvoice).where(eq(paymentInvoice.id, replayId(network, key)));
  },
});

/** In-memory MppStore for unit tests and single-process local demos (never for multi-isolate production). */
export const memoryMppStore = (): MppStore => {
  const replays = new Set<string>();
  const channels = new Map<string, ChannelMarkState>();

  return {
    advanceChannelMark: async ({ channelId, cumulativeDrops, minIncrementDrops, network }) => {
      const key = `${network}:${channelId.toUpperCase()}`;
      const existing = channels.get(key);

      if (existing?.finalized) {
        return { ok: false, previousDrops: existing.cumulativeDrops, reason: 'finalized' };
      }

      const previousDrops = existing?.cumulativeDrops ?? 0n;

      if (cumulativeDrops <= previousDrops) {
        return { ok: false, previousDrops, reason: 'replay' };
      }

      if (cumulativeDrops - previousDrops < minIncrementDrops) {
        return { ok: false, previousDrops, reason: 'insufficient' };
      }

      channels.set(key, { cumulativeDrops, finalized: false });

      return { ok: true, previousDrops };
    },
    claimReplay: async (network, key) => {
      const full = replayId(network, key);

      if (replays.has(full)) {
        return false;
      }
      replays.add(full);

      return true;
    },
    finalizeChannel: async (network, channelId) => {
      const key = `${network}:${channelId.toUpperCase()}`;
      const existing = channels.get(key);

      if (existing?.finalized) {
        return false;
      }

      channels.set(key, { cumulativeDrops: existing?.cumulativeDrops ?? 0n, finalized: true });

      return true;
    },
    readChannelMark: async (network, channelId) =>
      channels.get(`${network}:${channelId.toUpperCase()}`) ?? null,
    releaseReplay: async (network, key) => {
      replays.delete(replayId(network, key));
    },
  };
};

export const purgeExpiredPaymentInvoices = async (now: number = Date.now()) => {
  const cutoff = new Date(now);
  await db
    .delete(paymentInvoice)
    .where(
      and(
        lt(paymentInvoice.expiresAt, cutoff),
        or(isNull(paymentInvoice.claimedUntil), lt(paymentInvoice.claimedUntil, cutoff)),
      ),
    );
};
