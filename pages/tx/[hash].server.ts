import * as v from 'valibot';
import { defineHandler, defineHead, type InferProps } from 'void';
import { env } from 'void/env';
import { txHash } from '../../src/xrpl/schemas.ts';
import { txAbsent } from '../../src/xrpl/serverClient.ts';

export type Props = InferProps<typeof loader>;

// The receipt itself is read from the ledger in the browser; the server only rejects what cannot be a hash.
export const loader = defineHandler(async (c) => {
  const hash = (c.req.param('hash') ?? '').toUpperCase();

  if (!v.is(txHash, hash)) {
    return c.notFound();
  }

  // Only the full-history node's definite txnNotFound is a 404. A transaction submitted a moment ago that the node has
  // not seen yet is still rendered, with its status, so the browser can show it once it appears; an unreachable node
  // leaves the status at 200.
  if (await txAbsent(env.XRPL_NETWORK, hash)) {
    c.status(404);
  }

  return { hash };
});

export const head = defineHead(() => ({ title: 'Donation receipt' }));
