import * as v from 'valibot';
import { defineHandler } from 'void';
import { storage } from 'void/storage';
import { hex } from '../../../src/xrpl/schemas.ts';

export const GET = defineHandler.withValidator({
  params: v.object({ hash: v.pipe(hex(64, 64), v.toUpperCase()) }),
})(async (c, { params: { hash } }) => {
  const object = await storage.get(`photos/${hash}`);

  if (!object) {
    return c.notFound();
  }

  const headers = new Headers();
  object.writeHttpMetadata(headers);
  headers.set('etag', object.httpEtag);
  // The key is the content's own hash, so the bytes behind this URL never change.
  headers.set('cache-control', 'public, max-age=31536000, immutable');
  headers.set('content-disposition', 'attachment');

  return new Response(object.body, { headers });
});
