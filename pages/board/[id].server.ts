import * as v from 'valibot';
import { defineHandler, defineHead, type InferProps } from 'void';
import { db, eq } from 'void/db';
import { post } from '../../db/schema.ts';
import { postColumns, postViews } from '../../src/social/postRows.ts';

export type Props = InferProps<typeof loader>;

const postIdParam = v.pipe(v.string(), v.regex(/^[0-9A-F]{64}$/));

export const loader = defineHandler(async (c) => {
  const id = v.safeParse(postIdParam, c.req.param('id') ?? '');

  if (!id.success) {
    return c.notFound();
  }

  const rows = await db.select(postColumns).from(post).where(eq(post.id, id.output)).limit(1);
  const [view] = await postViews(rows);

  return view ? { post: view } : c.notFound();
});

export const head = defineHead(() => ({ title: 'Board post' }));
