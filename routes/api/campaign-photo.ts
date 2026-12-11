import * as v from 'valibot';
import { defineHandler } from 'void';
import { requireAuth } from 'void/auth';
import { storage } from 'void/storage';
import { PHOTO_MAX_BYTES, photoHash, photoType } from '../../src/social/photo.ts';
import { fromBase64Url } from '../../src/xrpl/hex.ts';

// Organizers upload a cover or report photo before the signed mutation names its hash. Content-addressed, so a
// photo whose campaign is never created only costs storage. Login is required to keep anonymous uploads out.
export const postBody = v.object({
  photo: v.pipe(v.string(), v.maxLength(Math.ceil(PHOTO_MAX_BYTES / 3) * 4), v.base64()),
});

export const POST = defineHandler.withValidator({ body: postBody })(async (c, { body }) => {
  requireAuth(c);
  const bytes = fromBase64Url(body.photo);
  const contentType = photoType(bytes);

  if (!contentType) {
    return c.json({ error: 'invalid photo' }, 400);
  }

  const hash = photoHash(bytes);
  await storage.put(`photos/${hash}`, bytes, { httpMetadata: { contentType } });

  return { hash };
});
