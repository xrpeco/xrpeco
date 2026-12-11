import { Hono } from 'hono';

const app = new Hono<{ Bindings: { ASSETS: { fetch: typeof fetch } } }>();

// Slidev deep links (/5, /presenter/3, /ja/overview) are client routes: an HTML navigation that misses a file gets
// its deck's shell, the Japanese one under /ja/.
app.get('*', async (c) => {
  const res = await c.env.ASSETS.fetch(c.req.raw);

  if (res.status !== 404 || !c.req.header('Accept')?.includes('text/html')) {
    return res;
  }

  const shell = new URL(c.req.path.startsWith('/ja/') ? '/ja/' : '/', c.req.url);

  return c.env.ASSETS.fetch(new Request(shell));
});

export default app;
