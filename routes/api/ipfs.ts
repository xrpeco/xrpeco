import * as v from 'valibot';
import { defineHandler } from 'void';
import { env } from 'void/env';
import { jsonValue } from '../../src/agent/schema.ts';
import { pinJsonToIpfs } from '../../src/lib/ipfs.ts';
import { requireVerifiedEmail } from '../../src/user/emailVerification.ts';

const CONTENT_MAX_BYTES = 32 * 1024;

export const postBody = v.object({
  content: jsonValue,
  name: v.pipe(v.string(), v.trim(), v.minLength(1), v.maxLength(80)),
});

export const GET = defineHandler((c) =>
  c.json({
    configured: Boolean(env.PINATA_JWT),
    gateway: env.PINATA_GATEWAY,
    provider: 'pinata',
  }),
);

// Pins go to the deploy's own Pinata account, so login is required to keep anonymous pins out, and a confirmed email
// address while confirmation is on. Each user spends their own daily slice, so one account cannot take the whole day.
export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  const user = requireVerifiedEmail(c);
  const serializedSize = new TextEncoder().encode(JSON.stringify(body.content)).byteLength;

  if (serializedSize > CONTENT_MAX_BYTES) {
    return c.json({ error: 'too_large' }, 413);
  }

  // Without Pinata the content stays on the origin and R2, so this is not an error.
  if (!env.PINATA_JWT) {
    return c.json({ configured: false }, 200);
  }

  const pinned = await pinJsonToIpfs({ by: user.id, content: body.content, name: body.name });

  if (!pinned) {
    return c.json({ error: 'pin_failed' }, 502);
  }

  return c.json({ configured: true, ...pinned }, 201);
});
