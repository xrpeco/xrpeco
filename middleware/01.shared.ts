import { defineMiddleware } from 'void';
import { getUser } from 'void/auth';
import { env } from 'void/env';
import type { SharedData } from '../src/lib/shared.ts';
import { isStaff } from '../src/lib/staff.ts';
import { turnstileKeys } from '../src/lib/turnstile.ts';

declare module 'void' {
  interface CloudContextVariables {
    shared: SharedData;
  }
}

export default defineMiddleware(async (context, next) => {
  const user = getUser();
  const url = new URL(context.req.raw.url);

  context.set('shared', {
    auth: {
      user: user
        ? {
            email: user.email,
            emailVerified: user.emailVerified,
            id: user.id,
            name: user.name,
            staff: isStaff(user),
          }
        : null,
    },
    emailVerification: Boolean(env.EMAIL_FROM),
    network: env.XRPL_NETWORK,
    origin: url.origin,
    turnstileSiteKey: (await turnstileKeys(env, context.req.raw)).siteKey ?? null,
  });

  await next();

  // Void auth appends headers after this middleware; asset responses can be immutable.
  context.res = new Response(context.res.body, context.res);
});
