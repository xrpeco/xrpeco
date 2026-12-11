import { defineHandler, defineHead, type InferProps } from 'void';
import { releasedBoxAccounts } from '../src/campaign/releasedBoxes.ts';

export type Props = InferProps<typeof loader>;

// One cached ledger read for every card's release badge; null when the ledger could not be read.
export const loader = defineHandler(async (c) => ({
  released: await releasedBoxAccounts(new URL(c.req.url).origin, (task) =>
    c.executionCtx.waitUntil(task),
  ),
}));

// Without this the home tab reads "xrpeco | xrpeco" (site title plus the "%s | xrpeco" template).
export const head = defineHead(() => ({ title: 'Home' }));
