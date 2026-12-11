import type { Context, MiddlewareHandler } from 'hono';
import { accepts } from 'hono/accepts';
import type { RequestIdVariables } from 'hono/request-id';

// After the routes answered, clean up what fell through:
// - A path that found nothing with a trailing slash gets one redirect to the path without it (301 for GET and HEAD,
//   308 keeps the method). Void already does this for pages; this covers the JSON API and route files.
// - A 401, 404 or 5xx that a browser asked for stays the page (pages/_not-found.tsx, pages/_error.tsx). An API
//   client gets JSON, with the request id to quote in a report.

type Env = { Variables: RequestIdVariables };

const wantsJson = (c: Context) =>
  c.req.path.startsWith('/api/') ||
  accepts(c, {
    default: 'text/html',
    header: 'Accept',
    supports: ['text/html', 'application/json'],
  }) === 'application/json';

// `//evil.example/` and `/\evil.example/` read as other hosts to a browser, so they stay the 404 they are.
const isSafeRedirect = (path: string) => /^\/[^/\\]/.test(path) && !/%5c|%2f%2f/i.test(path);

// Hono's `c.res` setter copies the old headers, the old Content-Length included, which would cut the new body off.
const replace = (c: Context, response: Response) => {
  c.res = response;
  c.res.headers.delete('content-length');
};

const fallback: MiddlewareHandler<Env> = async (c, next) => {
  await next();

  const { status } = c.res;

  if (status !== 401 && status !== 404 && status < 500) {
    return;
  }

  const path = c.req.path;

  if (status === 404 && path.length > 1 && path.endsWith('/') && isSafeRedirect(path)) {
    const url = new URL(c.req.url);
    const safe = c.req.method === 'GET' || c.req.method === 'HEAD';

    url.pathname = path.replace(/\/+$/, '') || '/';
    replace(c, c.redirect(url.toString(), safe ? 301 : 308));

    return;
  }

  if (!wantsJson(c) || c.res.headers.get('content-type')?.includes('application/json')) {
    return;
  }

  const requestId = c.get('requestId');

  if (status === 401) {
    replace(c, c.json({ error: 'unauthorized' }, 401));
  } else if (status === 404) {
    replace(c, c.json({ error: 'not_found', path, requestId }, 404));
  } else {
    replace(c, Response.json({ error: 'server_error', requestId }, { status }));
  }
};

export default fallback;
