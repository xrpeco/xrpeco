import { defineHandler } from 'void';
import { issuerDidOf } from '../api/issuers.ts';

// The DID document an issuer's DIDSet URI names (tools/demo/issuer-did.ts). People get none: their DID stays implicit.
export const GET = defineHandler((c) => {
  const document = issuerDidOf(c.req.param('address') ?? '', c.req.url);

  if (!document) {
    return c.notFound();
  }

  return c.body(JSON.stringify(document), 200, {
    'cache-control': 'public, max-age=300',
    'content-type': 'application/did+json',
  });
});
