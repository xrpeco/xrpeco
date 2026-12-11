import { and, count, db, eq, inArray } from 'void/db';
import { post, postReport, postReview, publicAuthor } from '../../db/schema.ts';
import { D1_MAX_PARAMS, inChunks } from '../lib/d1.ts';
import { evaluatePostTrust } from './moderation.ts';
import { applyReports } from './report.ts';

export const postColumns = {
  address: post.address,
  at: post.at,
  body: post.body,
  id: post.id,
  kind: post.kind,
  lat: post.lat,
  lng: post.lng,
  message: post.message,
  photo: post.photo,
  prefecture: post.prefecture,
  publicKey: post.publicKey,
  signature: post.signature,
};

type PostRow = { [K in keyof typeof postColumns]: (typeof post.$inferSelect)[K] };

/** Rows as the board shows them: report count, staff verdict, trust, and whether the author made their posts public. */
export const postViews = async (rows: ReadonlyArray<PostRow>) => {
  const ids = rows.map((row) => row.id);
  const authors = [...new Set(rows.map((row) => row.address))];

  const [reportCounts, reviews, publicAuthors] =
    ids.length === 0
      ? [[], [], []]
      : await Promise.all([
          Promise.all(
            inChunks(ids, D1_MAX_PARAMS).map((chunk) =>
              db
                .select({ postId: postReport.postId, reports: count() })
                .from(postReport)
                .where(inArray(postReport.postId, chunk))
                .groupBy(postReport.postId),
            ),
          ).then((parts) => parts.flat()),
          Promise.all(
            inChunks(ids, D1_MAX_PARAMS).map((chunk) =>
              db
                .select({ postId: postReview.postId, verdict: postReview.verdict })
                .from(postReview)
                .where(inArray(postReview.postId, chunk)),
            ),
          ).then((parts) => parts.flat()),
          Promise.all(
            // `eq(publicAuthor.public, true)` consumes 1 of D1's 100 bind slots.
            inChunks(authors, D1_MAX_PARAMS - 1).map((chunk) =>
              db
                .select({ address: publicAuthor.address })
                .from(publicAuthor)
                .where(and(inArray(publicAuthor.address, chunk), eq(publicAuthor.public, true))),
            ),
          ).then((parts) => parts.flat()),
        ]);

  const reportsOf = new Map(reportCounts.map((row) => [row.postId, row.reports]));
  const verdictOf = new Map(reviews.map((row) => [row.postId, row.verdict]));
  const open = new Set(publicAuthors.map((row) => row.address));

  return rows.map((row) => {
    const reports = reportsOf.get(row.id) ?? 0;
    const verdict = verdictOf.get(row.id) ?? null;

    return {
      ...row,
      authorPublic: open.has(row.address),
      reports,
      trust: applyReports(
        evaluatePostTrust({
          body: row.body,
          hasLocation: row.lat !== null && row.lng !== null,
          hasPhoto: row.photo !== null,
        }),
        { reports, verdict },
      ),
      verdict,
    };
  });
};
