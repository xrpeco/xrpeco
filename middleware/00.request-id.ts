import type { MiddlewareHandler } from 'hono';
import { requestId, type RequestIdVariables } from 'hono/request-id';

// Cloudflare's Ray ID names the request in its own logs too, so one ID finds it in both places.
const assignId = requestId({
  generator: (c) => c.req.header('cf-ray') ?? crypto.randomUUID(),
});

// hono's requestId sets the header before `next()`, which a handler returning its own `Response` drops (Void's
// validator 400s do). Stamping it afterwards puts it on every response, errors included.
const stampId: MiddlewareHandler<{ Variables: RequestIdVariables }> = async (c, next) => {
  await assignId(c, next);
  c.res.headers.set('x-request-id', c.get('requestId'));
};

export default stampId;
