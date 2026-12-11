import type { MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';

// Public documents that browsers, XRPL explorers and NFT viewers fetch cross-origin (the Hanko stamp NFTs' metadata
// and image), and the issuer DID / VC documents that another origin's verifier reads.
const PUBLIC_CORS = new Set([
  '/.well-known/did-configuration.json',
  '/.well-known/xrp-ledger.toml',
  '/api/hanko-nft',
  '/api/openapi.json',
  '/llms.txt',
]);

// Prefixes: one document per address, under the issuer DID's own path.
const PUBLIC_CORS_PREFIXES = ['/did/'];

const allowAll = cors({ allowMethods: ['GET', 'HEAD', 'OPTIONS'], origin: '*' });

const isPublicCorsPath = (path: string) =>
  PUBLIC_CORS.has(path) || PUBLIC_CORS_PREFIXES.some((prefix) => path.startsWith(prefix));

const publicCors: MiddlewareHandler = (c, next) =>
  isPublicCorsPath(c.req.path) ? allowAll(c, next) : next();

export default publicCors;
