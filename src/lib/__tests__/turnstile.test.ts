import { afterEach, beforeEach, describe, expect, test, vi } from 'vite-plus/test';
import {
  E2E_TOKEN_HEADER,
  TURNSTILE_DUMMY_TOKEN,
  TURNSTILE_TEST_KEYS,
  turnstileKeys,
  verifyTurnstile,
} from '../turnstile.ts';

const E2E = 'e'.repeat(64);

const env = {
  TURNSTILE_E2E_TOKEN: E2E,
  TURNSTILE_SECRET_KEY: 'real-secret',
  TURNSTILE_SITE_KEY: 'real-site',
};

const real = { e2e: false, secret: 'real-secret', siteKey: 'real-site' };

const testKeys = {
  e2e: true,
  secret: TURNSTILE_TEST_KEYS.alwaysPass.secret,
  siteKey: TURNSTILE_TEST_KEYS.alwaysPass.siteKey,
};

const request = (token?: string) =>
  new Request('https://xrp.eco/api/faucet', {
    headers: token === undefined ? {} : { [E2E_TOKEN_HEADER]: token },
    method: 'POST',
  });

beforeEach(() => {
  vi.stubEnv('PROD', true);
});

afterEach(() => {
  vi.unstubAllEnvs();
});

test('a production build hands out the test keys only for the exact E2E token', async () => {
  expect(await turnstileKeys(env, request())).toEqual(real);
  expect(await turnstileKeys(env, request('e'.repeat(63)))).toEqual(real);
  expect(await turnstileKeys(env, request(`${E2E}x`))).toEqual(real);
  expect(await turnstileKeys(env, request(E2E))).toEqual(testKeys);
});

test.each([
  ['unset', undefined, '', real],
  ['5 characters', 'short', 'short', real],
  ['31 characters', 'k'.repeat(31), 'k'.repeat(31), real],
  ['32 characters', 'k'.repeat(32), 'k'.repeat(32), testKeys],
])(
  'the bypass for an E2E token that is %s: only 32 characters or more is a secret',
  async (_name, token, sent, expected) => {
    expect(await turnstileKeys({ ...env, TURNSTILE_E2E_TOKEN: token }, request(sent))).toEqual(
      expected,
    );
  },
);

test('a production build without keys refuses instead of falling back to the test keys', async () => {
  const keys = await turnstileKeys({}, request());

  expect(keys).toEqual({ e2e: false, secret: undefined, siteKey: undefined });
  expect(
    await verifyTurnstile(request(), { action: 'faucet', keys, token: TURNSTILE_DUMMY_TOKEN }),
  ).toBe('turnstile_unavailable');
});

test('outside production an unset key is the always-pass test key', async () => {
  vi.stubEnv('PROD', false);

  expect(await turnstileKeys({}, request())).toEqual({ ...testKeys, e2e: false });
});

test('on a real host the test secret passes only for a request that carried the E2E token', async () => {
  const leaked = { e2e: false, secret: TURNSTILE_TEST_KEYS.alwaysPass.secret, siteKey: undefined };

  const check = (keys: typeof leaked) =>
    verifyTurnstile(request(), { action: 'faucet', keys, token: TURNSTILE_DUMMY_TOKEN });

  expect(await check(leaked)).toBe('turnstile_unavailable');
  expect(await check({ ...leaked, e2e: true })).toBeUndefined();
});

test('a non-prod stage (test keys) gets through a production build on a local host only', async () => {
  const stage = {
    TURNSTILE_SECRET_KEY: TURNSTILE_TEST_KEYS.alwaysPass.secret,
    TURNSTILE_SITE_KEY: TURNSTILE_TEST_KEYS.alwaysPass.siteKey,
  };

  const signUp = async (url: string) => {
    const incoming = new Request(url, { method: 'POST' });

    return verifyTurnstile(incoming, {
      action: 'signup',
      keys: await turnstileKeys(stage, incoming),
      token: TURNSTILE_DUMMY_TOKEN,
    });
  };

  expect(
    await signUp('http://localhost:4173/api/auth/passkey/verify-registration'),
  ).toBeUndefined();
  expect(await signUp('https://staging.example.com/api/auth/passkey/verify-registration')).toBe(
    'turnstile_unavailable',
  );
});

const reply = (body: unknown, init: ResponseInit = {}) =>
  vi.fn<typeof fetch>(
    async (_url: string | URL | Request, _init?: RequestInit) =>
      new Response(JSON.stringify(body), { status: 200, ...init }),
  );

describe('the siteverify call with a real secret', () => {
  const realKeys = { e2e: false, secret: 'real-secret', siteKey: 'real-site' };
  const url = 'https://xrp.eco/api/faucet';

  const verify = (token: string | undefined = TURNSTILE_DUMMY_TOKEN) =>
    verifyTurnstile(new Request(url, { method: 'POST' }), {
      action: 'faucet',
      keys: realKeys,
      token,
    });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('sends the secret and token to siteverify and passes a reply naming this action and host', async () => {
    const fetchMock = reply({ success: true, action: 'faucet', hostname: 'xrp.eco' });
    vi.stubGlobal('fetch', fetchMock);

    expect(await verify()).toBeUndefined();

    const call = fetchMock.mock.calls[0];
    const init = call?.[1];
    expect(call?.[0]).toBe('https://challenges.cloudflare.com/turnstile/v0/siteverify');
    const body = init?.body as FormData;
    expect(init?.method).toBe('POST');
    expect(body.get('secret')).toBe('real-secret');
    expect(body.get('response')).toBe(TURNSTILE_DUMMY_TOKEN);
  });

  test('refuses a token earned for another action or host', async () => {
    vi.stubGlobal('fetch', reply({ success: true, action: 'signup', hostname: 'xrp.eco' }));
    expect(await verify()).toBe('turnstile_failed');

    vi.stubGlobal('fetch', reply({ success: true, action: 'faucet', hostname: 'evil.example' }));
    expect(await verify()).toBe('turnstile_failed');
  });

  test('refuses when siteverify says the token is not valid', async () => {
    vi.stubGlobal('fetch', reply({ success: false, action: 'faucet', hostname: 'xrp.eco' }));

    expect(await verify()).toBe('turnstile_failed');
  });

  test('fails closed when siteverify is unreachable, errors, or sends no JSON', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => {
        throw new TypeError('network down');
      }),
    );
    expect(await verify()).toBe('turnstile_unavailable');

    vi.stubGlobal('fetch', reply({ success: true }, { status: 503 }));
    expect(await verify()).toBe('turnstile_unavailable');

    vi.stubGlobal(
      'fetch',
      vi.fn<typeof fetch>(async () => new Response('<html>', { status: 200 })),
    );
    expect(await verify()).toBe('turnstile_unavailable');
  });

  test('refuses an oversized token without calling siteverify', async () => {
    const fetchMock = reply({ success: true, action: 'faucet', hostname: 'xrp.eco' });
    vi.stubGlobal('fetch', fetchMock);

    expect(await verify('t'.repeat(2049))).toBe('turnstile_failed');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
