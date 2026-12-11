import type { MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { etag } from 'hono/etag';
import type { CloudBindings } from 'void';
import { rateLimitKey } from '../src/lib/rateLimitKey.ts';
import { PHOTO_MAX_BYTES } from '../src/social/photo.ts';

const KB = 1024;

const limitBody = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: (limited) => limited.json({ error: 'too_large' }, 413),
  });

// Matches each route's validator: a post carries its photo as base64; an agent turn holds up to 20 × 2000
// characters, three UTF-8 bytes each for Japanese.
const WRITES = new Map([
  ['/api/agent', { body: limitBody(128 * KB), limiter: 'RATE_STRICT' as const }],
  // The password paths stay open for the seeded accounts, and Better Auth's own limiter counts inside one isolate
  // only, so the edge bucket is what makes guessing one password across a deploy slow.
  ['/api/auth/sign-in/email', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  ['/api/auth/sign-in/username', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  ['/api/anpi', { body: limitBody(16 * KB), limiter: 'RATE_WRITE' as const }],
  [
    '/api/campaign-photo',
    { body: limitBody(Math.ceil(PHOTO_MAX_BYTES / 3) * 4 + KB), limiter: 'RATE_WRITE' as const },
  ],
  ['/api/faucet', { body: limitBody(16 * KB), limiter: 'RATE_STRICT' as const }],
  // The mock identity authority: each residence check signs up to three credential transactions with its key.
  ['/api/authority', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  // A stamp pin: the donor's ledger history from an XRPL node, and a pin on the deploy's Pinata plan.
  ['/api/hanko-nft', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  // Pins to the deploy's paid Pinata account; the route also needs a login and caps the JSON at 32 KB.
  ['/api/ipfs', { body: limitBody(64 * KB), limiter: 'RATE_STRICT' as const }],
  // After each send from the app: one UPDATE that marks the touched boxes for the next indexer tick.
  ['/api/ledger-touch', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // Each release reads its escrow's creating tx and every gift it cites from an XRPL node before it hands out a fulfillment.
  ['/api/match', { body: limitBody(4 * KB), limiter: 'RATE_WRITE' as const }],
  // Live subscribe/unsubscribe control: one small POST per tab connect or prefecture switch.
  ['/api/news-live', { body: limitBody(16 * KB), limiter: 'RATE_WRITE' as const }],
  [
    '/api/posts',
    {
      body: limitBody(Math.ceil(PHOTO_MAX_BYTES / 3) * 4 + 16 * KB),
      limiter: 'RATE_WRITE' as const,
    },
  ],
  // An author's signed choice to show their posts together: one small row.
  ['/api/post-authors', { body: limitBody(4 * KB), limiter: 'RATE_WRITE' as const }],
  // A signed report or a staff verdict: one small row each.
  ['/api/post-reports', { body: limitBody(4 * KB), limiter: 'RATE_WRITE' as const }],
  ['/api/proxy-anpi', { body: limitBody(16 * KB), limiter: 'RATE_WRITE' as const }],
  // Every accepted subscription is a row the cron sends to forever, so registering is rationed like a relief action.
  ['/api/push/subscribe', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  // Each relief action signs and submits real testnet transactions with the server-held keys.
  ['/api/relief-ledger', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  ['/api/relief-demo', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  // An approval signs with a relief key and may send the co-signed transaction and the steps after it.
  ['/api/relief-cosign', { body: limitBody(KB), limiter: 'RATE_STRICT' as const }],
  // Each POST reads the payout's tx and the box's credential from an XRPL node before it signs.
  ['/api/senbazuru', { body: limitBody(4 * KB), limiter: 'RATE_STRICT' as const }],
  // An admin's role change: one row update and one log row.
  ['/api/staff-roles', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // Each dry run is a round trip to an XRPL node.
  ['/api/simulate', { body: limitBody(16 * KB), limiter: 'RATE_WRITE' as const }],
  ['/mcp', { body: limitBody(16 * KB), limiter: 'RATE_WRITE' as const }],
  // fate batches every page's reads into one POST, so normal browsing makes many per minute; this looser bucket
  // only stops floods. Writes inside it also need a login or a wallet proof.
  ['/fate', { body: limitBody(256 * KB), limiter: 'RATE_READ' as const }],
  // fate's live (SSE) subscribe/unsubscribe control: one POST per live view on connect, all of them on reconnect.
  ['/fate-live', { body: limitBody(128 * KB), limiter: 'RATE_READ' as const }],
]);

// GETs that cost something. /api/call/ice hands out TURN relay credentials, and a paid video relay settles an x402
// payment on the ledger. Each GET /api/relief-ledger reads three donor accounts' history from an XRPL node (the page
// polls it every 5 s, 12 a minute), and each GET /api/relief-receipts their NFTs and history. Each GET /api/match does
// three D1 reads and, for a sponsor, up to 8 HMACs. GET /api/senbazuru reads a box's crane state from the ledger, so a
// flood of it is cut too. GET /api/proxy-anpi lists a name's reports from KV, up to five list calls a lookup, on a
// daily quota.
const GETS = new Map([
  ['/api/call/ice', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  ['/api/match', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  ['/api/proxy-anpi', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  ['/api/relief-ledger', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  ['/api/relief-receipts', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  ['/api/senbazuru', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // Each request below reaches D1 or an outside service, and the Worker runs before any HTTP cache, so a flood of
  // distinct query strings is cut here. Cache API hits count too: they are cheap, but not free.
  // The ledger or D1 totals behind the NFT metadata.
  ['/api/hanko-nft', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // Fetches the toml of whatever domain an account names, and reads the account from an XRPL node.
  ['/api/domain', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // One GSI request per ~1 km cell that is not cached yet. The board looks up every post's cell on one page load,
  // so this takes the looser bucket; the Cache API keeps a cell for 30 days.
  ['/api/geo/reverse', { body: limitBody(KB), limiter: 'RATE_READ' as const }],
  // One Frankfurter request per distinct date.
  ['/api/fx', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // D1, KV, R2 and an XRPL node on every call; an uptime monitor needs one a minute.
  ['/api/health', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // The first step of a passkey sign-up answers PASSKEY_EMAIL_TAKEN before the Turnstile check (that runs when the
  // credential is verified), so an unmetered GET lists which addresses have accounts. A sign-up makes one or two.
  [
    '/api/auth/passkey/generate-register-options',
    { body: limitBody(KB), limiter: 'RATE_STRICT' as const },
  ],
  // Sign-in: each call stores a challenge row in D1 that only the daily purge removes (crons/periodic.ts).
  [
    '/api/auth/passkey/generate-authenticate-options',
    { body: limitBody(KB), limiter: 'RATE_WRITE' as const },
  ],
  // Live streams: each connect opens a Durable Object named by a client-chosen connection id and holds it while the
  // stream is open. A page connects once and again only after a drop.
  ['/fate-live', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  ['/api/news-live', { body: limitBody(KB), limiter: 'RATE_WRITE' as const }],
  // D1 reads. Browsing polls them, so they share the looser bucket that fate uses.
  ['/api/news', { body: limitBody(KB), limiter: 'RATE_READ' as const }],
  ['/api/agent-feed', { body: limitBody(KB), limiter: 'RATE_READ' as const }],
  // JMA / P2P quake feeds behind the platform cache, one entry per prefecture.
  ['/api/disaster', { body: limitBody(KB), limiter: 'RATE_READ' as const }],
  // D1 on every query. An address query may also fetch the toml its account names, so it takes the
  // /api/domain bucket (see `isAccountLookup`).
  ['/api/search', { body: limitBody(KB), limiter: 'RATE_READ' as const }],
]);

// Paths under one prefix share a bucket. A map pans in dozens of GSI tiles, each its own path. A /tx/:hash page view
// asks the full-history XRPL node for the transaction, uncached. Both take the looser bucket.
const PREFIX_RULE = { body: limitBody(KB), limiter: 'RATE_READ' as const };
const PREFIXES = ['/api/shelters/', '/tx/'];

const prefixOf = (path: string) => PREFIXES.find((prefix) => path.startsWith(prefix));

const isAccountLookup = (path: string, search: URLSearchParams) =>
  path === '/api/search' && /^r[1-9A-HJ-NP-Za-km-z]{24,34}$/.test(search.get('q')?.trim() ?? '');

// Public, changing JSON: browsers revalidate every time and get a body-less 304 when nothing changed.
const REVALIDATED = new Set(['/api/anpi', '/api/posts', '/api/proxy-anpi']);

const RETRY_AFTER_SECONDS = '60';

const withEtag = etag();

// ponytail: keyed by `${ip} ${name}` (per path/prefix per IP), so one shelter Wi-Fi or carrier NAT shares a bucket per route;
// key by wallet address after the signature check if shelters hit it.
const limits: MiddlewareHandler<{ Bindings: CloudBindings }> = async (c, next) => {
  const path = c.req.path;
  const prefix = prefixOf(path);

  // DELETE reaches /api/push/subscribe and the signed deletions on /api/anpi, /api/posts and /api/proxy-anpi; PUT is
  // the staff path of /api/authority and /api/post-reports.
  // Hono answers HEAD from the GET handler, so HEAD takes the GET rules; skipping them runs the same work unmetered.
  const method = c.req.method === 'HEAD' ? 'GET' : c.req.method;

  const write =
    method === 'POST' || method === 'PUT' || method === 'DELETE'
      ? WRITES.get(path)
      : method === 'GET'
        ? prefix
          ? PREFIX_RULE
          : GETS.get(path)
        : undefined;

  // A GET can be both limited and revalidated (/api/proxy-anpi), so the limit wraps this instead of standing in for it.
  const revalidates =
    c.req.method === 'GET' &&
    (REVALIDATED.has(path) ||
      path.startsWith('/api/photos/') ||
      path === '/.well-known/xrp-ledger.toml');

  const answer = async () => {
    if (!revalidates) {
      return next();
    }

    await withEtag(c, next);

    if (REVALIDATED.has(path) && !c.res.headers.has('cache-control')) {
      c.res.headers.set('cache-control', 'no-cache');
    }
  };

  if (!write) {
    return answer();
  }

  const ip = rateLimitKey(c.req.header('cf-connecting-ip') ?? 'unknown');
  const search = new URL(c.req.url).searchParams;

  const bucket = isAccountLookup(path, search) ? 'RATE_WRITE' : write.limiter;

  const name = prefix ?? path;
  const { success } = await c.env[bucket].limit({ key: `${ip} ${name}` });

  if (!success) {
    const headers = { 'retry-after': RETRY_AFTER_SECONDS };

    // An MCP client parses JSON-RPC only and shows a bare `{ error }` as an invalid response. -32000 is the
    // JSON-RPC range for server errors; the request's id is unknown before the body is read.
    return path === '/mcp'
      ? c.json(
          {
            error: {
              code: -32_000,
              message: `Rate limited, retry after ${RETRY_AFTER_SECONDS} s`,
            },
            id: null,
            jsonrpc: '2.0',
          },
          429,
          headers,
        )
      : c.json({ error: 'rate_limited' }, 429, headers);
  }

  return write.body(c, answer);
};

export default limits;
