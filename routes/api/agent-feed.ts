import { defineHandler } from 'void';
import { env } from 'void/env';
import { runTool } from '../../src/agent/tools.ts';

// Goodwill policy: all charity/disaster transparency data is 100% free and open.
// Only high-bandwidth video-chat TURN relay uses optional x402 micro-support (/api/call/ice).
export const GET = defineHandler(async (c) => {
  const origin = new URL(c.req.url).origin;

  const campaigns = await runTool(
    'feed',
    'find_campaigns',
    {},
    { everyBox: true, network: env.XRPL_NETWORK, origin },
  );

  if ('error' in campaigns) {
    return c.json({ error: campaigns.error }, 502);
  }

  return c.json(
    {
      campaigns: campaigns.result,
      generatedAt: Date.now(),
      license: 'CC0-1.0',
      pricing: 'free-goodwill',
    },
    200,
    { 'cache-control': 'public, max-age=30, stale-while-revalidate=120' },
  );
});
