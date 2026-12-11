import * as v from 'valibot';
import { defineHandler } from 'void';
import { and, db, desc, eq, gte, inArray, lt, lte } from 'void/db';
import { env } from 'void/env';
import { storage } from 'void/storage';
import { campaign, campaignUpdate, post } from '../../db/schema.ts';
import { D1_MAX_PARAMS, inChunks } from '../../src/lib/d1.ts';
import { PREFECTURES } from '../../src/lib/prefectures.ts';
import { checkDeletion, deletionBody } from '../../src/social/deletion.ts';
import { PHOTO_MAX_BYTES, photoHash, photoType } from '../../src/social/photo.ts';
import { checkPost, parseArea, POST_KINDS, postId } from '../../src/social/post.ts';
import { postColumns, postViews } from '../../src/social/postRows.ts';
import { isDeleted, markDeleted } from '../../src/social/tombstone.ts';
import { readAccount } from '../../src/xrpl/account.ts';
import { isClockAhead } from '../../src/xrpl/anpi.ts';
import { fromBase64Url } from '../../src/xrpl/hex.ts';
import { serverClient } from '../../src/xrpl/serverClient.ts';

const NEAR_DEGREES = 0.2;
const AUTHORS_MAX = 100;
// Up to 8 non-author bindings (`kind`, `pref`, `before`, 4× `near`, `limit`) can share the same D1 statement.
const AUTHOR_CHUNK = D1_MAX_PARAMS - 8;

export const postBody = v.object({
  k: v.pipe(v.string(), v.maxLength(80)),
  m: v.pipe(v.string(), v.maxLength(1000)),
  // Base64 of the photo whose hash the signed message names; sent with the post so neither lands alone.
  photo: v.optional(
    v.pipe(v.string(), v.maxLength(Math.ceil(PHOTO_MAX_BYTES / 3) * 4), v.base64()),
  ),
  s: v.pipe(v.string(), v.regex(/^[0-9A-Fa-f]{2,200}$/)),
});

export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const nowUnix = Math.floor(Date.now() / 1000);
  const fields = checkPost(body, nowUnix);

  if (!fields) {
    // 425: valid but dated ahead of this clock. The phone keeps it and retries, where a 400 would drop it for good.
    return isClockAhead(checkPost, body, nowUnix)
      ? c.json({ error: 'clock ahead' }, 425)
      : c.json({ error: 'invalid post' }, 400);
  }

  const id = postId(body.s);

  if (await isDeleted({ at: fields.at, id, kind: 'post', owner: fields.address })) {
    return c.json({ error: 'deleted' }, 400);
  }

  if (fields.photo || body.photo) {
    const bytes = fromBase64Url(body.photo ?? '');
    const contentType = photoType(bytes);

    if (!contentType || photoHash(bytes) !== fields.photo) {
      return c.json({ error: 'invalid photo' }, 400);
    }

    // Each photo is up to 1.5 MB kept in R2 with no expiry, and a bare key costs nothing, so a photo needs a funded
    // ledger account behind it. Text posts stay open to any key (they also go out offline).
    if ((await readAccount(serverClient(env.XRPL_NETWORK), fields.address)).status !== 'active') {
      return c.json({ error: 'unfunded photo poster' }, 403);
    }

    await storage.put(`photos/${fields.photo}`, bytes, { httpMetadata: { contentType } });
  }

  const area = parseArea(fields.area);

  await db
    .insert(post)
    .values({
      address: fields.address,
      at: fields.at,
      body: fields.body,
      id,
      kind: fields.kind,
      lat: area?.lat ?? null,
      lng: area?.lng ?? null,
      message: body.m,
      photo: fields.photo || null,
      prefecture: fields.prefecture || null,
      publicKey: body.k,
      signature: body.s,
    })
    .onConflictDoNothing();

  return c.json({ ok: true });
});

export const getQuery = v.object({
  // ponytail: at most 100 authors per request keeps the URL short; page the contact feed if books grow past that.
  author: v.optional(
    v.pipe(
      v.string(),
      v.maxLength(AUTHORS_MAX * 36),
      v.transform((list) => list.split(',').filter(Boolean)),
      v.maxLength(AUTHORS_MAX),
    ),
  ),
  // The `at` of the oldest post already shown; the next page is strictly older. Posts sharing that second are skipped by design.
  before: v.optional(v.pipe(v.string(), v.regex(/^\d{1,13}$/), v.transform(Number))),
  kind: v.optional(v.picklist(POST_KINDS)),
  limit: v.optional(
    v.pipe(v.string(), v.regex(/^\d{1,3}$/), v.transform(Number), v.minValue(1), v.maxValue(100)),
    '50',
  ),
  near: v.optional(
    v.pipe(
      v.string(),
      v.transform(parseArea),
      v.check((area) => area !== null),
    ),
  ),
  pref: v.optional(v.picklist(PREFECTURES)),
});

export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const near = query.near;

  const queryPage = (authors?: ReadonlyArray<string>) =>
    db
      .select(postColumns)
      .from(post)
      .where(
        and(
          query.kind ? eq(post.kind, query.kind) : undefined,
          query.pref ? eq(post.prefecture, query.pref) : undefined,
          authors ? inArray(post.address, authors) : undefined,
          query.before === undefined ? undefined : lt(post.at, query.before),
          near ? gte(post.lat, near.lat - NEAR_DEGREES) : undefined,
          near ? lte(post.lat, near.lat + NEAR_DEGREES) : undefined,
          near ? gte(post.lng, near.lng - NEAR_DEGREES) : undefined,
          near ? lte(post.lng, near.lng + NEAR_DEGREES) : undefined,
        ),
      )
      .orderBy(desc(post.at), desc(post.id))
      .limit(query.limit);

  const rows =
    query.author && query.author.length > AUTHOR_CHUNK
      ? (await Promise.all(inChunks(query.author, AUTHOR_CHUNK).map(queryPage)))
          .flat()
          .sort((a, b) => b.at - a.at || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0))
          .slice(0, query.limit)
      : await queryPage(query.author);

  return c.json(await postViews(rows));
});

export const deleteBody = deletionBody;

// R2 photos are keyed by content hash, so a post shares its photo with any post or campaign holding the same bytes.
const photoInUse = async (hash: string) => {
  const [posts, campaigns, updates] = await db.batch([
    db.select({ id: post.id }).from(post).where(eq(post.photo, hash)).limit(1),
    db.select({ id: campaign.id }).from(campaign).where(eq(campaign.photo, hash)).limit(1),
    db
      .select({ id: campaignUpdate.id })
      .from(campaignUpdate)
      .where(eq(campaignUpdate.photo, hash))
      .limit(1),
  ]);

  return posts.length > 0 || campaigns.length > 0 || updates.length > 0;
};

export const DELETE = defineHandler.withValidator({ body: deleteBody })(async (c, { body }) => {
  const request = checkDeletion(body, Math.floor(Date.now() / 1000));

  if (!request || request.kind !== 'post') {
    return c.json({ error: 'invalid deletion' }, 400);
  }

  const row = await db.query.post.findFirst({
    columns: { address: true, id: true, photo: true },
    where: eq(post.id, request.id),
  });

  if (row && row.address !== request.address) {
    return c.json({ error: 'not yours' }, 403);
  }

  const tombstone = markDeleted({
    at: request.at,
    id: request.id,
    kind: 'post',
    owner: request.address,
  });

  if (row) {
    await db.batch([tombstone, db.delete(post).where(eq(post.id, row.id))]);

    if (row.photo && !(await photoInUse(row.photo))) {
      await storage.delete(`photos/${row.photo}`);
    }
  } else {
    await tombstone;
  }

  return c.json({ ok: true });
});
