import * as v from 'valibot';
import { defineScheduled } from 'void';
import { fateStream } from '../src/fate/live.ts';
import { fateLive } from '../src/fate/server.ts';
import { indexAll } from '../src/index/indexer.ts';

export const cron = '*/2 * * * *';

// Read from the scheduled event's bindings, not `void/env`: Cloudflare cron runs leave `void/env` at its default.
const bindings = v.object({
  XRPL_NETWORK: v.optional(
    v.picklist(['xrpl:mainnet', 'xrpl:testnet', 'xrpl:devnet']),
    'xrpl:testnet',
  ),
});

export default defineScheduled((_controller, runtimeEnv) => {
  const { XRPL_NETWORK } = v.parse(bindings, runtimeEnv ?? {});

  return fateLive.withContext({ env: runtimeEnv, stream: fateStream }, () =>
    indexAll(XRPL_NETWORK),
  );
});
