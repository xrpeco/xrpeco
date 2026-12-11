import type { MiddlewareHandler } from 'hono';
import { env } from 'void/env';

// `env` and the list are read on every request, so the parse is kept per value: production traffic only ever sees
// one AUTH_ORIGINS.
let parsed: { list: string | undefined; origins: Array<string> } | null = null;

const originsOf = (list: string | undefined) => {
  const cached = parsed;

  if (cached !== null && cached.list === list) {
    return cached.origins;
  }

  const origins = (list ?? '').split(',').flatMap((entry) => {
    try {
      return [new URL(entry.trim()).origin];
    } catch {
      return [];
    }
  });

  parsed = { list, origins };

  return origins;
};

/**
 * Once `AUTH_ORIGINS` names the custom domain first, a workers.dev host listed after it only redirects there, path and
 * query kept, so nobody signs in, makes a wallet or installs the app on a host that is no longer used. It stays listed
 * because the ledger still names it (DIDs, stamps), and those links must keep resolving. Preview URLs are never
 * listed and localhost never ends in workers.dev, so neither is redirected.
 */
const canonicalHost: MiddlewareHandler = async (c, next) => {
  // Nearly every request is already on the custom domain: the Host header settles that without parsing the URL.
  const host = c.req.header('host');

  if (host !== undefined && !/\.workers\.dev(?::\d+)?$/i.test(host)) {
    return next();
  }

  const url = new URL(c.req.url);

  if (!url.hostname.endsWith('.workers.dev')) {
    return next();
  }

  const [primary, ...others] = originsOf(env.AUTH_ORIGINS);

  if (primary && others.includes(url.origin)) {
    return c.redirect(`${primary}${url.pathname}${url.search}`, 308);
  }

  await next();
};

export default canonicalHost;
