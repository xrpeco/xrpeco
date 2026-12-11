import * as v from 'valibot';
import { defineHandler } from 'void';
import { env } from 'void/env';
import { serverClient } from '../../src/xrpl/serverClient.ts';
import { simulateTransaction, unsignedTxSchema } from '../../src/xrpl/simulate.ts';

export const txBody = v.object({
  tx: unsignedTxSchema,
});

export const GET = defineHandler((c) =>
  c.json({
    description:
      'POST an unsigned XRPL transaction `{ "tx": { "TransactionType": "...", "Account": "r..." } }` to dry-run it safely without signing or submitting.',
    network: env.XRPL_NETWORK,
    pricing: 'free-goodwill',
  }),
);

export const POST = defineHandler.withValidator({ body: txBody })(async (c, { body }) => {
  const client = serverClient(env.XRPL_NETWORK);
  const result = await simulateTransaction(client, body.tx);

  return c.json({ network: env.XRPL_NETWORK, ...result }, 200, {
    'cache-control': 'no-store',
  });
});
