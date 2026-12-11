import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { testUtils } from 'better-auth/plugins';
import { afterEach, beforeEach, expect, test, vi } from 'vite-plus/test';
import authConfig from '../../../auth.ts';
import { authSchema, clearTables, db } from '../../test/sqliteDb.ts';
import { CLOSED_BOX_KEEPER } from '../accountDeletion.ts';

const ORIGIN = 'http://localhost:5173';
const DAY_MS = 24 * 60 * 60 * 1000;

vi.mock('void/db', () => ({ db: {} }));

vi.mock('void/env', () => ({ env: {} }));

const makeAuth = () => {
  const options = authConfig({
    defaults: {},
    dialect: 'sqlite',
    env: {},
    request: new Request(ORIGIN),
  });

  return betterAuth({
    ...options,
    baseURL: ORIGIN,
    database: drizzleAdapter(db, { provider: 'sqlite', schema: authSchema }),
    plugins: [...(options.plugins ?? []), testUtils()],
    secret: 'a-test-secret-that-is-long-enough-for-better-auth',
  });
};

beforeEach(() => {
  clearTables('passkey', 'session', 'account', 'verification', 'user');
  vi.useFakeTimers({ now: new Date('2026-11-28T09:00:00Z'), toFake: ['Date'] });
});

afterEach(() => {
  vi.useRealTimers();
});

// registration.requireSession is off so a passkey can create an account, which also drops Better Auth's
// fresh-session gate for a signed-in user adding a credential. A stolen day-old cookie must not enrol one.
const registrationOptions = async (auth: ReturnType<typeof makeAuth>, headers: Headers) => {
  headers.set('origin', ORIGIN);

  return auth.handler(
    new Request(`${ORIGIN}/api/auth/passkey/generate-register-options`, { headers }),
  );
};

const signedIn = async (auth: ReturnType<typeof makeAuth>) => {
  const context = await auth.$context;

  const user = await context.internalAdapter.createUser(
    { email: 'hana@example.com', emailVerified: true, name: 'Hana' },
    { method: 'passkey' },
  );

  return context.test.getAuthHeaders({ userId: user.id });
};

test('a signed-in user with a fresh session can start adding a passkey', async () => {
  const auth = makeAuth();

  expect((await registrationOptions(auth, await signedIn(auth))).status).toBe(200);
});

test('a session older than the fresh window cannot start adding a passkey', async () => {
  const auth = makeAuth();
  const headers = await signedIn(auth);

  vi.setSystemTime(Date.now() + 2 * DAY_MS);

  const response = await registrationOptions(auth, headers);

  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'SESSION_NOT_FRESH' });
});

test('a session older than the fresh window cannot finish adding a passkey either', async () => {
  const auth = makeAuth();
  const headers = await signedIn(auth);

  vi.setSystemTime(Date.now() + 2 * DAY_MS);
  headers.set('origin', ORIGIN);
  headers.set('content-type', 'application/json');

  const response = await auth.handler(
    new Request(`${ORIGIN}/api/auth/passkey/verify-registration`, {
      body: JSON.stringify({ response: {} }),
      headers,
      method: 'POST',
    }),
  );

  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ code: 'SESSION_NOT_FRESH' });
});

type ResolveUser = (input: { context: string; ctx: unknown }) => Promise<{ name: string }>;

const resolveUserFor = async (auth: ReturnType<typeof makeAuth>, email: string) => {
  const plugin = auth.options.plugins?.find(({ id }) => id === 'passkey');

  // SAFETY: the passkey plugin keeps the options it was built with; auth.ts sets `registration.resolveUser`.
  const { registration } = (plugin && 'options' in plugin ? plugin.options : null) as {
    registration: { resolveUser: ResolveUser };
  };

  return registration.resolveUser({
    context: JSON.stringify({ email, name: 'Hana' }),
    // SAFETY: resolveUser reads `ctx.context.internalAdapter` only.
    ctx: { context: await auth.$context },
  });
};

// closed-boxes@xrp.eco.invalid is the keeper that inherits closed boxes, created on first use. If a sign-up took
// that address first, the keeper insert would hit the unique email index and no one could delete their account.
test('a passkey sign-up cannot take the closed-box keeper email, nor any address on a reserved .invalid host', async () => {
  const auth = makeAuth();

  for (const email of [CLOSED_BOX_KEEPER.email, 'anyone@example.invalid']) {
    await expect(resolveUserFor(auth, email)).rejects.toMatchObject({
      body: { code: 'PASSKEY_SIGN_UP_INVALID' },
    });
  }

  await expect(resolveUserFor(auth, 'hana@example.com')).resolves.toMatchObject({ name: 'Hana' });
});
