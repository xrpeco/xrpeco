import * as v from 'valibot';
import { defineHandler } from 'void';
import { db, eq, lte } from 'void/db';
import { publicAuthor } from '../../db/schema.ts';
import { authorBody, checkAuthorChoice } from '../../src/social/author.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';

export const getQuery = v.object({ address: classicAddress });

/** Whether this address chose to show its posts together. Private unless it said otherwise. */
export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const row = await db.query.publicAuthor.findFirst({
    where: eq(publicAuthor.address, query.address),
  });

  return c.json({ public: row?.public ?? false });
});

export const postBody = authorBody;

/** The author's signed choice. A choice signed before the stored one is ignored, so an old "public" cannot return. */
export const POST = defineHandler.withValidator({ body: authorBody })(async (c, { body }) => {
  const choice = checkAuthorChoice(body, Math.floor(Date.now() / 1000));

  if (!choice) {
    return c.json({ error: 'invalid choice' }, 400);
  }

  await db
    .insert(publicAuthor)
    .values(choice)
    .onConflictDoUpdate({
      set: { at: choice.at, public: choice.public },
      setWhere: lte(publicAuthor.at, choice.at),
      target: publicAuthor.address,
    });

  return c.json({ ok: true });
});
