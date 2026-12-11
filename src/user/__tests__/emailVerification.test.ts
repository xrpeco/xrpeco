import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { createEmailVerificationToken } from 'better-auth/api';
import { testUtils } from 'better-auth/plugins';
import { type Handler, Hono } from 'hono';
import { afterEach, beforeAll, beforeEach, expect, test, vi } from 'vite-plus/test';
import { createEmailTestHarness, type EmailTestHarness } from 'void/email/testing';
import authConfig from '../../../auth.ts';
import { POST as pinToIpfs } from '../../../routes/api/ipfs.ts';
import { TURNSTILE_DUMMY_TOKEN, TURNSTILE_TOKEN_HEADER } from '../../lib/turnstile.ts';
import { allowConsole } from '../../test/console.ts';
import { partialFake } from '../../test/fakes.ts';
import { authSchema, clearTables, db } from '../../test/sqliteDb.ts';
import { COOLDOWN_CODE, UNVERIFIED_CODE } from '../emailVerification.ts';
import { VERIFIED_CALLBACK } from '../verifiedCallback.ts';

const FROM = 'xrpeco <noreply@mail.xrp.eco>';
const ORIGIN = 'http://localhost:5173';
const SECRET = 'a-test-secret-that-is-long-enough-for-better-auth';

const { env } = vi.hoisted(() => ({
  // SAFETY: tests assign a sender string; the product reads both as optional strings.
  env: { EMAIL_FROM: undefined as string | undefined, PINATA_JWT: undefined as string | undefined },
}));

vi.mock('void/db', () => ({ db: {} }));

vi.mock('void/env', () => ({ env }));

const makeAuth = (emailFrom: string | undefined) => {
  const options = authConfig({
    defaults: {},
    dialect: 'sqlite',
    env: { EMAIL_FROM: emailFrom },
    request: new Request(ORIGIN),
  });

  return betterAuth({
    ...options,
    baseURL: ORIGIN,
    database: drizzleAdapter(db, { provider: 'sqlite', schema: authSchema }),
    plugins: [...(options.plugins ?? []), testUtils()],
    secret: SECRET,
  });
};

type Auth = ReturnType<typeof makeAuth>;

type AfterVerification = (input: {
  context: string;
  ctx: unknown;
  user: { displayName: string; id: string; name: string };
}) => Promise<void>;

/** The passkey sign-up's last step, the one auth.ts runs once the browser has proved the new credential. */
const signUp = async (auth: Auth, email: string, locale = 'en-US') => {
  const plugin = (await auth.$context).options.plugins?.find(({ id }) => id === 'passkey');

  // SAFETY: the passkey plugin keeps the options it was built with; auth.ts sets `registration.afterVerification`.
  const { afterVerification } = partialFake<
    unknown,
    { registration: { afterVerification: AfterVerification } }
  >(plugin && 'options' in plugin ? plugin.options : null).registration;

  const id = crypto.randomUUID();

  await afterVerification({
    context: JSON.stringify({ email, name: 'Hana' }),
    // SAFETY: the hook reads `ctx.context` (session, internalAdapter, secret, baseURL) and `ctx.request` only.
    ctx: {
      context: await auth.$context,
      request: new Request(`${ORIGIN}/api/auth/passkey/verify-registration`, {
        headers: { 'accept-language': locale, [TURNSTILE_TOKEN_HEADER]: TURNSTILE_DUMMY_TOKEN },
        method: 'POST',
      }),
    },
    user: { displayName: email, id, name: 'Hana' },
  });

  return id;
};

const isVerified = async (auth: Auth, id: string) =>
  (await (await auth.$context).internalAdapter.findUserById(id))?.emailVerified;

const linkIn = (text: string | undefined) => text?.match(/https?:\/\/\S+/)?.[0] ?? '';

const open = (auth: Auth, link: string) => auth.handler(new Request(link));

const resend = async (auth: Auth, userId: string | null, email: string, locale = 'en-US') => {
  const headers = userId
    ? await (await auth.$context).test.getAuthHeaders({ userId })
    : new Headers();

  headers.set('accept-language', locale);
  headers.set('content-type', 'application/json');
  headers.set('origin', ORIGIN);

  return auth.handler(
    new Request(`${ORIGIN}/api/auth/send-verification-email`, {
      body: JSON.stringify({ callbackURL: VERIFIED_CALLBACK, email }),
      headers,
      method: 'POST',
    }),
  );
};

let inbox: EmailTestHarness;
let auth: Auth;

// One auth instance for the tests that send mail: every one of them signs up its own address.
beforeAll(() => {
  auth = makeAuth(FROM);
});

beforeEach(() => {
  clearTables('passkey', 'session', 'account', 'verification', 'user');
  vi.useFakeTimers({ now: new Date('2026-11-28T09:00:00Z'), toFake: ['Date'] });
  inbox = createEmailTestHarness();
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => {
  inbox.dispose();
  vi.useRealTimers();
  env.EMAIL_FROM = undefined;
});

test('a passkey sign-up mails one confirmation link, and opening it confirms the address', async () => {
  const id = await signUp(auth, 'Hana@Example.com');

  expect(inbox.messages).toHaveLength(1);
  const [mail] = inbox.messages;
  expect(mail.from.email).toBe('noreply@mail.xrp.eco');
  expect(mail.to).toEqual([{ email: 'hana@example.com' }]);
  expect(mail.subject).toBe('Confirm your email for xrpeco');
  expect(mail.text).not.toContain('Hana');
  expect(await isVerified(auth, id)).toBe(false);

  const link = linkIn(mail.text);
  expect(link.startsWith(`${ORIGIN}/api/auth/verify-email?token=`)).toBe(true);

  const response = await open(auth, link);
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe(VERIFIED_CALLBACK);
  // The link confirms the address; it is not a way in.
  expect(response.headers.get('set-cookie') ?? '').not.toContain('session_token');
  expect(await isVerified(auth, id)).toBe(true);
});

test('the email is written in the language the browser asked for, Japanese otherwise', async () => {
  await signUp(auth, 'minh@example.com', 'vi-VN');
  await signUp(auth, 'ji@example.com', 'ko');
  await signUp(auth, 'li@example.com', 'zh-CN,zh;q=0.9');
  await signUp(auth, 'anna@example.com', 'de-DE');

  expect(inbox.messages.map(({ subject }) => subject)).toEqual([
    'Xác nhận email cho xrpeco',
    'xrpeco 이메일 주소 확인',
    '确认您在 xrpeco 的电子邮件地址',
    'xrpeco メールアドレスの確認',
  ]);
});

test('an expired link is refused and leaves the address unconfirmed', async () => {
  const id = await signUp(auth, 'expired@example.com');

  vi.setSystemTime(new Date('2026-11-28T10:00:01Z'));
  const response = await open(auth, linkIn(inbox.messages[0].text));

  expect(response.headers.get('location')).toBe(`${VERIFIED_CALLBACK}&error=TOKEN_EXPIRED`);
  expect(await isVerified(auth, id)).toBe(false);
});

test('a link signed with another secret is refused', async () => {
  const id = await signUp(auth, 'forged@example.com');

  const forged = await createEmailVerificationToken(
    'not-the-deploy-secret-but-just-as-long-as-it',
    'forged@example.com',
    undefined,
    3600,
    { userId: id },
  );

  const response = await open(auth, `${ORIGIN}/api/auth/verify-email?token=${forged}`);

  expect(response.status).toBe(401);
  expect(await isVerified(auth, id)).toBe(false);
});

test('sending the link again waits a minute per address and needs the account owner', async () => {
  const id = await signUp(auth, 'resend@example.com');

  const tooSoon = await resend(auth, id, 'resend@example.com');
  expect(tooSoon.status).toBe(429);
  expect(await tooSoon.json()).toMatchObject({ code: COOLDOWN_CODE });
  expect(inbox.messages).toHaveLength(1);

  expect((await resend(auth, null, 'resend@example.com')).status).toBe(401);

  vi.setSystemTime(new Date('2026-11-28T09:01:01Z'));
  expect((await resend(auth, id, 'resend@example.com', 'ko-KR')).status).toBe(200);
  expect(inbox.messages).toHaveLength(2);
  expect(inbox.messages[1].subject).toBe('xrpeco 이메일 주소 확인');
  expect((await resend(auth, id, 'resend@example.com')).status).toBe(429);

  await open(auth, linkIn(inbox.messages[1].text));
  expect(await isVerified(auth, id)).toBe(true);
});

test('without EMAIL_FROM sign-up mails nothing and resending is not offered', async () => {
  // Own instance: this is the deploy without a sender.
  const unconfigured = makeAuth(undefined);
  const id = await signUp(unconfigured, 'hana@example.com');

  expect(inbox.messages).toHaveLength(0);

  // better-auth logs that the email is off; the response code below is what the test asserts.
  allowConsole('error', /verification/i);
  const res = await resend(unconfigured, id, 'hana@example.com');
  expect(res.status).toBe(400);
  expect(await res.json()).toMatchObject({ code: 'VERIFICATION_EMAIL_NOT_ENABLED' });
});

// A bare Hono app with the session user set the way Void's auth middleware sets it.
// SAFETY: the route reads only `c.get('user')` and its validated body.
const pinAs = (emailVerified: boolean) =>
  new Hono<{ Variables: { user: { emailVerified: boolean; id: string } } }>()
    .use(async (c, next) => {
      c.set('user', { emailVerified, id: 'u1' });
      await next();
    })
    .post('/api/ipfs', partialFake<typeof pinToIpfs, Handler>(pinToIpfs))
    .request('/api/ipfs', {
      body: JSON.stringify({ content: { boxes: 1 }, name: 'hankocho.json' }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

test('while confirmation is on, an unconfirmed account cannot pin to IPFS', async () => {
  env.EMAIL_FROM = FROM;

  const refused = await pinAs(false);
  expect(refused.status).toBe(403);
  expect(await refused.json()).toMatchObject({ error: UNVERIFIED_CODE });
  expect((await pinAs(true)).status).toBe(200);

  env.EMAIL_FROM = undefined;
  expect((await pinAs(false)).status).toBe(200);
});
