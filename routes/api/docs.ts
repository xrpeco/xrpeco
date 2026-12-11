import { Scalar } from '@scalar/hono-api-reference';
import { defineHandler } from 'void';

// Pinned: this page runs on the wallet's origin, so it must not follow a new CDN release on its own.
export const SCALAR_BUNDLE_URL =
  'https://cdn.jsdelivr.net/npm/@scalar/api-reference@1.87.0/dist/browser/standalone.js';

const reference = Scalar({
  cdn: SCALAR_BUNDLE_URL,
  pageTitle: 'xrpeco API Reference',
  theme: 'kepler',
  url: '/api/openapi.json',
});

export const GET = defineHandler((c) => reference(c, async () => {}));
