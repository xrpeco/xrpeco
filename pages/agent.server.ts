import { defineHandler, defineHead, type InferProps } from 'void';
import { db, eq } from 'void/db';
import { campaign } from '../db/schema.ts';
import { boxFrom } from '../src/agent/box.ts';

export type Props = InferProps<typeof loader>;

// `?box=<id>` or `?from=/c/<id>`: the box the visitor asks about, so the first prompts can name it.
export const loader = defineHandler(async (c) => {
  const id = boxFrom(c.req.query('box'), c.req.query('from'));

  const box = id
    ? await db.query.campaign.findFirst({
        columns: { id: true, kind: true, title: true },
        where: eq(campaign.id, id),
      })
    : undefined;

  return { box: box ?? null };
});

export const head = defineHead(() => ({ title: 'Agent' }));
