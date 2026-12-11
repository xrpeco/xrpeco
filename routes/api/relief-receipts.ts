import * as v from 'valibot';
import { defineHandler } from 'void';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { readReceiptBook } from '../../src/relief/receipts.ts';
import { explorerNft } from '../../src/xrpl/network.ts';
import { txHash } from '../../src/xrpl/schemas.ts';
import { historyClient } from '../../src/xrpl/serverClient.ts';

const TESTNET = 'xrpl:testnet';

// `escrow` is a grant's EscrowCreate hash, as /api/relief-ledger lists it: only that grant's receipt.
export const getQuery = v.object({ escrow: v.optional(txHash) });

/**
 * The relief grants' living receipts (src/relief/receipts.ts), read from the donor funds' own NFTs and history: each
 * one's state now, the URIs it carried (mint, then rewrites) and its page on the explorer. Read-only.
 */
export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  const book = await readReceiptBook(historyClient(TESTNET));

  return c.json(
    {
      receipts: book
        .filter((receipt) => !query.escrow || receipt.escrow === query.escrow)
        .map((receipt) => ({
          ...receipt,
          explorer: explorerNft(NETWORK_PRESETS[TESTNET], receipt.tokenId),
        })),
    },
    200,
    // Public ledger data: a short shared cache spares the XRPL history reads and keeps the back/forward cache usable.
    { 'cache-control': 'public, max-age=15' },
  );
});
