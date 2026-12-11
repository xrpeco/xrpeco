import { defineHandler } from 'void';
import { listedToml } from '../../src/xrpl/domainToml.ts';

const CACHE_SECONDS = 300;

// https://xrpl.org/docs/references/xrp-ledger-toml — built from env by src/xrpl/domainToml.ts (the verifier only).
// CORS and ETag / 304 are applied by middleware/02.cors.ts and middleware/03.limits.ts.
export const GET = defineHandler(async (c) => {
  const url = new URL(c.req.url);
  const cache = await caches.open('xrp-ledger-toml');
  const key = new Request(`${url.origin}${url.pathname}`);
  let response = await cache.match(key);

  if (!response) {
    response = new Response(listedToml(), {
      headers: {
        'cache-control': `public, max-age=${CACHE_SECONDS}`,
        'content-type': 'application/toml; charset=utf-8',
      },
    });
    await cache.put(key, response.clone());
  }

  return response;
});
