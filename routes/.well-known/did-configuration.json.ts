import { defineHandler } from 'void';
import { didConfigurationOf } from '../api/issuers.ts';

// DIF Well Known DID Configuration: this origin names each issuer's DID back (the LinkedDomains of its document).
export const GET = defineHandler((c) => {
  c.header('cache-control', 'public, max-age=300');

  return c.json(didConfigurationOf(c.req.url, Math.floor(Date.now() / 1000)));
});
