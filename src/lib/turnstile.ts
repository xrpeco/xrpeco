import * as v from 'valibot';

// Cloudflare Turnstile, server side. The browser half is `turnstileClient.ts`; the contract between them is here.
// Only two actions are guarded, both anonymous and both spending something that is not free:
//   signup: an account unlocks the staff-only relief actions (`/api/relief-ledger` signs with the server-held keys) and
//           IPFS pinning (the deploy's Pinata pin quota), so accounts must not be mass-produced;
//   faucet: it pays out of one distribution account, so a script with many addresses could empty the day's quota.
// Not guarded on purpose: safety reports, the board and proxy reports. They are signed and rate limited per IP,
// and they are used in a disaster with a weak signal, where a third-party script that fails to load must not be
// able to stop someone from saying they are safe.

/** The pairs Cloudflare documents for testing (developers.cloudflare.com/turnstile/troubleshooting/testing/). */
export const TURNSTILE_TEST_KEYS = {
  alwaysFail: {
    secret: '2x0000000000000000000000000000000AA',
    siteKey: '2x00000000000000000000AB',
  },
  alwaysPass: {
    secret: '1x0000000000000000000000000000000AA',
    siteKey: '1x00000000000000000000AA',
  },
} as const;

/** Where the widget script, its frame and siteverify live: the CSP allows it (middleware/00.secure-headers.ts). */
export const TURNSTILE_ORIGIN = 'https://challenges.cloudflare.com';

/** The only token a test site key issues, and the only one the always-pass test secret accepts. */
export const TURNSTILE_DUMMY_TOKEN = 'XXXX.DUMMY.TOKEN.XXXX';

export const TURNSTILE_TOKEN_HEADER = 'x-turnstile-token';

/** Turnstile actions allow `[a-zA-Z0-9_-]{0,32}`; siteverify echoes the one the widget ran with. */
export type TurnstileAction = 'faucet' | 'signup';

type TurnstileRefusal = 'turnstile_failed' | 'turnstile_required' | 'turnstile_unavailable';

export const TURNSTILE_REFUSAL_STATUS = {
  turnstile_failed: 403,
  turnstile_required: 403,
  turnstile_unavailable: 503,
} as const satisfies Record<TurnstileRefusal, number>;

type TurnstileEnv = {
  TURNSTILE_E2E_TOKEN?: string;
  TURNSTILE_SECRET_KEY?: string;
  TURNSTILE_SITE_KEY?: string;
};

type TurnstileKeys = {
  e2e: boolean;
  secret: string | undefined;
  siteKey: string | undefined;
};

/** Sent by the deploy's own browser tests with TURNSTILE_E2E_TOKEN. */
export const E2E_TOKEN_HEADER = 'x-e2e-token';

/** A shorter token counts as unset, so a placeholder value cannot open the bypass. */
const MIN_E2E_TOKEN_LENGTH = 32;

/** Compares SHA-256 digests byte by byte without an early exit, so timing tells nothing about the token. */
const sameSecret = async (given: string, expected: string) => {
  const encoder = new TextEncoder();

  const [a, b] = await Promise.all(
    [given, expected].map(
      async (text) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text))),
    ),
  );

  let difference = 0;

  for (let index = 0; index < a.length; index++) {
    difference |= a[index]! ^ b[index]!;
  }

  return difference === 0;
};

/**
 * The keys in force for this request. Outside a production build an unset key is Cloudflare's always-pass test key,
 * so a fresh clone, `vp test` and CI need no account. A production build has no default: a deploy that forgot the
 * keys is refused (503) instead of letting everyone through. In production the test keys replace the real ones only
 * when the request carries TURNSTILE_E2E_TOKEN in `x-e2e-token`, so the deploy's own browser tests are not stopped
 * by a challenge (developers.cloudflare.com/turnstile/tutorials/excluding-turnstile-from-e2e-tests/).
 */
export const turnstileKeys = async (
  env: TurnstileEnv,
  request: Request,
): Promise<TurnstileKeys> => {
  const production = import.meta.env.PROD;
  const expected = env.TURNSTILE_E2E_TOKEN;
  const given = request.headers.get(E2E_TOKEN_HEADER);

  if (
    production &&
    expected &&
    expected.length >= MIN_E2E_TOKEN_LENGTH &&
    given &&
    (await sameSecret(given, expected))
  ) {
    return {
      e2e: true,
      secret: TURNSTILE_TEST_KEYS.alwaysPass.secret,
      siteKey: TURNSTILE_TEST_KEYS.alwaysPass.siteKey,
    };
  }

  return {
    e2e: false,
    secret:
      env.TURNSTILE_SECRET_KEY || (production ? undefined : TURNSTILE_TEST_KEYS.alwaysPass.secret),
    siteKey:
      env.TURNSTILE_SITE_KEY || (production ? undefined : TURNSTILE_TEST_KEYS.alwaysPass.siteKey),
  };
};

const SITEVERIFY_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/siteverify`;
const SITEVERIFY_TIMEOUT_MS = 5000;

/** Cloudflare's documented token ceiling; a longer one is refused without a siteverify call. */
const MAX_TOKEN_LENGTH = 2048;

const siteverifyReply = v.looseObject({
  action: v.optional(v.string()),
  hostname: v.optional(v.string()),
  success: v.boolean(),
});

const isLocalHost = (hostname: string) =>
  hostname === 'localhost' ||
  hostname.endsWith('.localhost') ||
  hostname === '127.0.0.1' ||
  hostname === '[::1]';

/**
 * `undefined` when the token passed. Fails closed: no key, no token, a refused token and an unreachable siteverify
 * all stop the request. A real secret's reply must also name this action and this host, so a token earned on
 * another page or site is useless here.
 */
export const verifyTurnstile = async (
  request: Request,
  {
    action,
    keys,
    token,
  }: { action: TurnstileAction; keys: TurnstileKeys; token: string | undefined },
): Promise<TurnstileRefusal | undefined> => {
  const production = import.meta.env.PROD;
  const { secret } = keys;

  if (!secret) {
    return 'turnstile_unavailable';
  }

  if (!token) {
    return 'turnstile_required';
  }

  if (token.length > MAX_TOKEN_LENGTH) {
    return 'turnstile_failed';
  }

  const { hostname } = new URL(request.url);

  // The test secrets answer without the network: their replies are fixed. The always-pass one accepts a public
  // constant, so a production build honors it only on a local host (`vp preview`) or for a request that carried the
  // E2E token, never otherwise.
  if (secret === TURNSTILE_TEST_KEYS.alwaysFail.secret) {
    return 'turnstile_failed';
  }

  if (secret === TURNSTILE_TEST_KEYS.alwaysPass.secret) {
    if (production && !isLocalHost(hostname) && !keys.e2e) {
      return 'turnstile_unavailable';
    }

    return token === TURNSTILE_DUMMY_TOKEN ? undefined : 'turnstile_failed';
  }

  const form = new FormData();

  form.set('secret', secret);
  form.set('response', token);

  const remoteIp = request.headers.get('cf-connecting-ip');

  if (remoteIp) {
    form.set('remoteip', remoteIp);
  }

  let response: Response;

  try {
    response = await fetch(SITEVERIFY_URL, {
      body: form,
      method: 'POST',
      signal: AbortSignal.timeout(SITEVERIFY_TIMEOUT_MS),
    });
  } catch {
    return 'turnstile_unavailable';
  }

  if (!response.ok) {
    return 'turnstile_unavailable';
  }

  const reply = v.safeParse(siteverifyReply, await response.json().catch(() => null));

  if (!reply.success) {
    return 'turnstile_unavailable';
  }

  if (!reply.output.success) {
    return 'turnstile_failed';
  }

  return reply.output.action === action && reply.output.hostname === hostname
    ? undefined
    : 'turnstile_failed';
};
