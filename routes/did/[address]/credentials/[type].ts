import { defineHandler } from 'void';
import { credentialDocumentOf } from '../../../api/issuers.ts';

// The VC document a credential's URI names (XLS-70): what the issuer means by the type, signed with its DID's VC key.
export const GET = defineHandler((c) => {
  const document = credentialDocumentOf(
    c.req.param('address') ?? '',
    c.req.param('type') ?? '',
    c.req.url,
    Math.floor(Date.now() / 1000),
  );

  if (!document) {
    return c.notFound();
  }

  return c.body(JSON.stringify(document), 200, {
    'cache-control': 'public, max-age=300',
    // A VC Data Model 1.1 document; application/vc (IANA) is reserved for VC 2.0.
    'content-type': 'application/ld+json',
  });
});
