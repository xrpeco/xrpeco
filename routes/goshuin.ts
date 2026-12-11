import { defineHandler } from 'void';

// NFTs minted before the rename carry /goshuin?address=… as their on-ledger external_url, which can never change.
export const GET = defineHandler(
  (c) =>
    new Response(null, {
      headers: { location: `/hanko${new URL(c.req.url).search}` },
      status: 301,
    }),
);
