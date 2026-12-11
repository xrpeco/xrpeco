import * as v from 'valibot';
import { defineHandler } from 'void';
import { count, db, desc, eq, isNull } from 'void/db';
import { env } from 'void/env';
import { post, postReport, postReview } from '../../db/schema.ts';
import { requireStaff } from '../../src/lib/staff.ts';
import { POST_VERDICTS } from '../../src/social/post.ts';
import { checkReport, reportBody } from '../../src/social/report.ts';
import { readAccount } from '../../src/xrpl/account.ts';
import { serverClient } from '../../src/xrpl/serverClient.ts';

const REVIEW_QUEUE_MAX = 50;

const isForeignKeyError = (error: unknown): boolean => {
  for (let current: unknown = error; current instanceof Error; current = current.cause) {
    if (
      current.message.includes('FOREIGN KEY constraint failed') ||
      current.message.includes('SQLITE_CONSTRAINT_FOREIGNKEY')
    ) {
      return true;
    }
  }

  return false;
};

export const postReportBody = reportBody;

/**
 * A wallet reports a post once; a second report from it changes nothing. Its own post cannot be reported. The
 * reporter must hold a funded ledger account: a bare key is free to mint, so three of them would otherwise relabel
 * anyone's post.
 */
export const POST = defineHandler.withValidator({ body: reportBody })(async (c, { body }) => {
  const report = checkReport(body, Math.floor(Date.now() / 1000));

  if (!report) {
    return c.json({ error: 'invalid report' }, 400);
  }

  const target = await db.query.post.findFirst({
    columns: { address: true },
    where: eq(post.id, report.postId),
  });

  if (!target) {
    return c.json({ error: 'no such post' }, 404);
  }

  if (target.address === report.address) {
    return c.json({ error: 'own post' }, 409);
  }

  if ((await readAccount(serverClient(env.XRPL_NETWORK), report.address)).status !== 'active') {
    return c.json({ error: 'unfunded reporter' }, 403);
  }
  try {
    await db
      .insert(postReport)
      .values({ at: report.at, postId: report.postId, reporter: report.address })
      .onConflictDoNothing();
  } catch (error) {
    if (isForeignKeyError(error)) {
      return c.json({ error: 'no such post' }, 404);
    }

    throw error;
  }

  const [{ reports }] = await db
    .select({ reports: count() })
    .from(postReport)
    .where(eq(postReport.postId, report.postId));

  if (reports === 0) {
    return c.json({ error: 'no such post' }, 404);
  }

  return c.json({ ok: true, reports });
});

/** Staff: reported posts nobody has reviewed yet, most reported first. */
export const GET = defineHandler(async (c) => {
  requireStaff(c);

  const reports = count(postReport.reporter);

  const rows = await db
    .select({
      address: post.address,
      at: post.at,
      body: post.body,
      id: post.id,
      kind: post.kind,
      prefecture: post.prefecture,
      reports,
    })
    .from(postReport)
    .innerJoin(post, eq(post.id, postReport.postId))
    .leftJoin(postReview, eq(postReview.postId, postReport.postId))
    .where(isNull(postReview.postId))
    .groupBy(post.id)
    .orderBy(desc(reports), desc(post.at))
    .limit(REVIEW_QUEUE_MAX);

  return c.json({ posts: rows });
});

export const reviewBody = v.object({
  postId: v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/)),
  verdict: v.picklist(POST_VERDICTS),
});

/** Staff: confirm or dismiss the reports on a post. A later decision replaces the earlier one. */
export const PUT = defineHandler.withValidator({ body: reviewBody })(async (c, { body }) => {
  const staff = requireStaff(c);

  const target = await db.query.post.findFirst({
    columns: { id: true },
    where: eq(post.id, body.postId),
  });

  if (!target) {
    return c.json({ error: 'no such post' }, 404);
  }

  const review = { reviewedAt: new Date(), reviewerId: staff.id, verdict: body.verdict };

  try {
    await db
      .insert(postReview)
      .values({ postId: body.postId, ...review })
      .onConflictDoUpdate({ set: review, target: postReview.postId });
  } catch (error) {
    if (isForeignKeyError(error)) {
      return c.json({ error: 'no such post' }, 404);
    }

    throw error;
  }

  return c.json({ ok: true });
});
