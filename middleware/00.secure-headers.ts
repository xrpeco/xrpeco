import type { MiddlewareHandler } from 'hono';
import { secureHeaders } from 'hono/secure-headers';
import { NETWORK_PRESETS } from 'xrp-dev/client';
import { TURNSTILE_ORIGIN } from '../src/lib/turnstile.ts';
import { nodeUrls } from '../src/xrpl/network.ts';

// Both networks the app can run on: one policy for every deploy, and the list stays short.
const XRPL_NODES = (['xrpl:mainnet', 'xrpl:testnet'] as const).flatMap((key) =>
  nodeUrls(NETWORK_PRESETS[key]),
);

const GSI_TILES = 'https://cyberjapandata.gsi.go.jp';
const SCALAR_CDN = 'https://cdn.jsdelivr.net';
// Cloudflare injects its Web Analytics beacon into every xrp.eco page; it loads from static. and reports to the apex.
const BEACON_SCRIPT = 'https://static.cloudflareinsights.com';
const BEACON_REPORT = 'https://cloudflareinsights.com';
// The stamp book reads `ipfs://` stamps' metadata here: the default `PINATA_GATEWAY`. ponytail: a static policy, so a
// PINATA_GATEWAY on another host must be listed here too.
const IPFS_GATEWAY = 'https://gateway.pinata.cloud';
// The testnet issuers' ledger DIDs name documents on the production host; a copy run elsewhere (Docker, `vp dev`) reads
// them there to show the issuer checks. Same origin on xrp.eco itself, which answers them with open CORS.
const PRODUCTION_ORIGIN = 'https://xrp.eco';
// The yen CSV reads XRP/JPY closing prices from bitbank's public API (src/campaign/jpyCsv.ts).
const BITBANK_PUBLIC = 'https://public.bitbank.cc';

// `'unsafe-inline'` scripts: Void's hydration payload and the theme script are inline without a nonce. The policy
// still stops scripts, frames, and connections to any other origin. It does not stop a navigation, so an injected
// inline script could still send data out by changing the page's address.
const sharedPolicy = {
  baseUri: ["'self'"],
  defaultSrc: ["'self'"],
  formAction: ["'self'"],
  frameAncestors: ["'none'"],
  objectSrc: ["'none'"],
};

const sharedOptions = {
  // Passkeys sign, the camera reads QR codes and joins video calls, the microphone carries /call and the relief
  // voice check, the map asks for location; nothing else is needed.
  permissionsPolicy: {
    camera: ['self'],
    geolocation: ['self'],
    microphone: ['self'],
    payment: [],
    publickeyCredentialsGet: ['self'],
    usb: [],
  },
  xFrameOptions: 'DENY' as const,
};

const defaultHeaders = secureHeaders({
  ...sharedOptions,
  contentSecurityPolicy: {
    ...sharedPolicy,
    // The service worker caches map tiles with fetch(), which its own copy of this policy checks as connect-src.
    connectSrc: [
      "'self'",
      GSI_TILES,
      BEACON_REPORT,
      TURNSTILE_ORIGIN,
      IPFS_GATEWAY,
      BITBANK_PUBLIC,
      PRODUCTION_ORIGIN,
      ...XRPL_NODES,
    ],
    // The production CSS inlines small font subsets as data: URLs; without this they are blocked.
    fontSrc: ["'self'", 'data:'],
    // Leaflet draws markers from data: URIs; shelter-map tiles come from GSI.
    imgSrc: ["'self'", 'data:', 'blob:', GSI_TILES],
    // The Turnstile challenge (sign-up, faucet) runs in a frame from this origin. The policy is one for every page
    // because a client-side navigation keeps the first page's policy.
    frameSrc: [TURNSTILE_ORIGIN],
    scriptSrc: ["'self'", "'unsafe-inline'", BEACON_SCRIPT, TURNSTILE_ORIGIN],
    styleSrc: ["'self'", "'unsafe-inline'"],
    // qr-scanner starts its decoder from a blob: URL.
    workerSrc: ["'self'", 'blob:'],
  },
});

// Scalar's standalone bundle loads from jsDelivr; allow it only on /api/docs.
const docsHeaders = secureHeaders({
  ...sharedOptions,
  contentSecurityPolicy: {
    ...sharedPolicy,
    connectSrc: ["'self'", SCALAR_CDN, BEACON_REPORT],
    fontSrc: ["'self'", 'data:', SCALAR_CDN],
    imgSrc: ["'self'", 'data:', 'blob:'],
    scriptSrc: ["'self'", "'unsafe-inline'", SCALAR_CDN, BEACON_SCRIPT],
    styleSrc: ["'self'", "'unsafe-inline'", SCALAR_CDN],
  },
});

const securityHeaders: MiddlewareHandler = (c, next) =>
  c.req.path === '/api/docs' ? docsHeaders(c, next) : defaultHeaders(c, next);

export default securityHeaders;
