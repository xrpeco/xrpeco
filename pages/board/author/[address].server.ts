import * as v from 'valibot';
import { defineHandler, defineHead, type InferProps } from 'void';
import { db, eq } from 'void/db';
import { publicAuthor } from '../../../db/schema.ts';
import { classicAddress } from '../../../src/xrpl/schemas.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const parsed = v.safeParse(classicAddress, c.req.param('address') ?? '');

  if (!parsed.success) {
    return c.notFound();
  }

  const row = await db.query.publicAuthor.findFirst({
    where: eq(publicAuthor.address, parsed.output),
  });

  return { address: parsed.output, open: row?.public ?? false };
});

export const head = defineHead(() => ({ title: 'Posts by this person' }));
