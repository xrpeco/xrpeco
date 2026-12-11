import type { MiddlewareHandler } from 'hono';
import { env } from 'void/env';
import {
  TURNSTILE_REFUSAL_STATUS,
  TURNSTILE_TOKEN_HEADER,
  turnstileKeys,
  verifyTurnstile,
  type TurnstileAction,
} from '../src/lib/turnstile.ts';

// The anonymous routes that spend something and have no login to lean on. Sign-up is guarded inside Better Auth
// (auth.ts), where the account is created. After 03.limits.ts: a flood is refused by the rate limit before it
// costs a siteverify call each.
const GUARDED = new Map<string, TurnstileAction>([['POST /api/faucet', 'faucet']]);

const turnstile: MiddlewareHandler = async (c, next) => {
  const action = GUARDED.get(`${c.req.method} ${c.req.path}`);

  if (!action) {
    return next();
  }

  const refusal = await verifyTurnstile(c.req.raw, {
    action,
    keys: await turnstileKeys(env, c.req.raw),
    token: c.req.header(TURNSTILE_TOKEN_HEADER),
  });

  return refusal ? c.json({ error: refusal }, TURNSTILE_REFUSAL_STATUS[refusal]) : next();
};

export default turnstile;
