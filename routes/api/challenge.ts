import { defineHandler } from 'void';
import { env } from 'void/env';
import { createChallenge } from 'xrp-dev/auth';
import { ECO_APP } from '../../src/xrpl/app.ts';

export const GET = defineHandler(async (c) => ({
  challenge: await createChallenge(env.ECO_CHALLENGE_SECRET, {
    app: ECO_APP,
    origin: new URL(c.req.url).origin,
  }),
}));
