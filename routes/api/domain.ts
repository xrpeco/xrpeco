import * as v from 'valibot';
import { defineHandler, defineMiddleware } from 'void';
import { checkDomain } from '../../src/xrpl/domainCheck.ts';
import { classicAddress } from '../../src/xrpl/schemas.ts';

// The ledger names the domain (only the account's key can set it) and the domain names the account back
// (only the site owner can publish the toml). Fetched here: browsers hit CORS and we cache the answer.
// `fresh` only changes the URL, so the browser's HTTP cache is skipped; checkDomain's own cache key leaves it out.
export const getQuery = v.object({ account: classicAddress, fresh: v.optional(v.string()) });

// Void builds a new Response from a returned object, so a header set inside the handler is dropped. Set after it.
// Only a 200 is shared: a refused query must not be cached at the edge.
const cacheTenMinutes = defineMiddleware(async (c, next) => {
  await next();

  if (c.res.ok) {
    c.header('cache-control', 'public, max-age=600');
  }
});

export const GET = defineHandler(
  cacheTenMinutes,
  defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
    const check = await checkDomain({ account: query.account, origin: new URL(c.req.url).origin });

    return check;
  }),
);
