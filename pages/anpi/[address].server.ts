import * as v from 'valibot';
import { defineHandler, defineHead, type InferProps } from 'void';
import { db, eq } from 'void/db';
import { anpi } from '../../db/schema.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const parsed = v.safeParse(classicAddress, c.req.param('address') ?? '');

  if (!parsed.success) {
    return c.notFound();
  }

  const address = parsed.output;
  const report = await db.query.anpi.findFirst({ where: eq(anpi.address, address) });

  return { address, report: report ?? null };
});

export const head = defineHead(() => ({ title: 'Safety check' }));
