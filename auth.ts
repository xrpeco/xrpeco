import { passkey } from '@better-auth/passkey';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { admin, username } from 'better-auth/plugins';
import * as v from 'valibot';
import { defineAuth } from 'void/auth';
import { userNameInput } from './src/fate/userName.ts';
import { TURNSTILE_TOKEN_HEADER, turnstileKeys, verifyTurnstile } from './src/lib/turnstile.ts';
import {
  LAST_PASSKEY_CODE,
  LAST_PASSKEY_MESSAGE,
  OWNS_BOXES_CODE,
  OWNS_BOXES_MESSAGE,
} from './src/user/accountCodes.ts';
import {
  emailVerificationOptions,
  holdResend,
  mailNewAccount,
} from './src/user/emailVerification.ts';
import { passkeyOrigins } from './src/user/passkeyOrigins.ts';

// Loaded inside the hooks, never at the top: it imports db/schema.ts, which re-exports the auth tables Void generates
// from this file, and on a fresh clone `void prepare` reads this file before that schema exists.
const accountDeletion = () => import('./src/user/accountDeletion.ts');

const ADD_PASSKEY_PATHS = new Set([
  '/passkey/generate-register-options',
  '/passkey/verify-registration',
]);

// Better Auth's own endpoints (sign-up, update-user) bypass the fate `user.update` rules, so the
// same name rules are enforced here for every write that carries a name.
const validateName = async (user: { name?: unknown }) => {
  if (user.name === undefined) {
    return;
  }

  const parsed = v.safeParse(userNameInput, { name: user.name });

  if (!parsed.success) {
    throw new APIError('BAD_REQUEST', { message: parsed.issues[0]?.message });
  }

  return { data: { ...user, name: parsed.output.name } };
};

// Sign-up with a passkey is passwordless: the browser proves it holds the new credential before
// the account exists, so the new account travels in the WebAuthn `context` string instead of a
// session. Only the code that runs inside the ceremony can read it.
const signUpProfile = v.object({
  // `.invalid` never receives mail (RFC 2606), and the closed-box keeper lives on it: a sign-up must not take its address.
  email: v.pipe(
    v.string(),
    v.email(),
    v.check(
      (email) => !email.toLowerCase().endsWith('.invalid'),
      'Use an email address that can receive mail.',
    ),
  ),
  name: userNameInput.entries.name,
});

/** The context arrives from the client, so a broken payload has to fail validation, not throw. */
const parseSignUpProfile = (context?: string | null) => {
  try {
    return v.safeParse(signUpProfile, JSON.parse(context ?? 'null'));
  } catch {
    return v.safeParse(signUpProfile, null);
  }
};

const emailTakenError = () =>
  new APIError('BAD_REQUEST', {
    code: 'PASSKEY_EMAIL_TAKEN',
    message: 'An account with this email already exists. Sign in with your passkey instead.',
  });

const readSignUpProfile = (context?: string | null) => {
  const parsed = parseSignUpProfile(context);

  if (!parsed.success) {
    throw new APIError('BAD_REQUEST', {
      code: 'PASSKEY_SIGN_UP_INVALID',
      message: parsed.issues[0]?.message ?? 'Invalid sign up details.',
    });
  }

  return { email: parsed.output.email.trim().toLowerCase(), name: parsed.output.name };
};

/** `EMAIL_FROM` turns email confirmation on (src/user/emailVerification.ts); unset or empty, it stays off. */
const emailSender = (env: { EMAIL_FROM?: unknown } | undefined) =>
  v.parse(v.optional(v.string()), env?.EMAIL_FROM) || undefined;

type BeforeHookCtx = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

// The only way in is the passkey sign-up, which carries the Turnstile check. Better Auth's own email sign-up
// endpoint would skip it, so over HTTP it is refused; the seed calls the API directly and has no request.
const refuseEmailSignUp = (ctx: BeforeHookCtx) => {
  if (ctx.request) {
    throw new APIError('FORBIDDEN', {
      code: 'EMAIL_SIGN_UP_DISABLED',
      message: 'Create an account with a passkey on /signup.',
    });
  }
};

// The admin plugin's endpoints would let an admin sign in as any account (impersonate-user), put a password on a
// passkey-only account (set-user-password), and set roles or ban and remove accounts without the role log /admin
// writes. The app uses none of them, so over HTTP every one is refused; the seed calls create-user directly.
const refuseAdminEndpoint = (ctx: BeforeHookCtx) => {
  if (ctx.request) {
    throw new APIError('NOT_FOUND', { code: 'ADMIN_ENDPOINT_DISABLED', message: 'Not found' });
  }
};

const throttleVerificationResend = async (
  ctx: BeforeHookCtx,
  env: { EMAIL_FROM?: unknown } | undefined,
) => {
  if (emailSender(env)) {
    await holdResend(ctx.context, await getSessionFromCtx(ctx));
  }
};

// requireSession is off so a passkey can create an account, which also drops Better Auth's fresh-session gate
// for a signed-in user adding one. Enforce the same rule here whenever a session comes with the request.
const requireFreshSession = async (ctx: BeforeHookCtx) => {
  const session = await getSessionFromCtx(ctx);
  const freshAgeMs = ctx.context.sessionConfig.freshAge * 1000;

  if (
    session &&
    freshAgeMs !== 0 &&
    Date.now() - session.session.createdAt.getTime() >= freshAgeMs
  ) {
    throw new APIError('FORBIDDEN', {
      code: 'SESSION_NOT_FRESH',
      message: 'Session is not fresh',
    });
  }
};

// The passkey plugin deletes whatever the owner asks for, after a separate count. The removal is done here in
// one statement instead (a returned value ends the request before the plugin runs), so an account whose only
// way in is one passkey keeps it even when two removals race.
const deletePasskeyKeepingOne = async (ctx: BeforeHookCtx) => {
  const session = await getSessionFromCtx(ctx);
  const id = v.safeParse(v.object({ id: v.string() }), ctx.body);

  // Left to the plugin, which answers 401 / 400 for these.
  if (!session || !id.success) {
    return;
  }

  const result = await (
    await accountDeletion()
  ).removePasskeyKeepingOne(session.user.id, id.output.id);

  if (result === 'last') {
    throw new APIError('BAD_REQUEST', {
      code: LAST_PASSKEY_CODE,
      message: LAST_PASSKEY_MESSAGE,
    });
  }

  if (result === 'missing') {
    throw new APIError('NOT_FOUND', {
      code: 'PASSKEY_NOT_FOUND',
      message: 'Passkey not found',
    });
  }

  return ctx.json({ status: true });
};

export default defineAuth(({ defaults, env, request }) => ({
  ...defaults,
  databaseHooks: {
    user: {
      create: { before: validateName },
      update: { before: validateName },
    },
  },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === '/sign-up/email') {
        refuseEmailSignUp(ctx);

        return;
      }

      if (ctx.path.startsWith('/admin/')) {
        refuseAdminEndpoint(ctx);

        return;
      }

      if (ctx.path === '/send-verification-email') {
        await throttleVerificationResend(ctx, env);

        return;
      }

      if (ADD_PASSKEY_PATHS.has(ctx.path)) {
        await requireFreshSession(ctx);

        return;
      }

      if (ctx.path === '/passkey/delete-passkey') {
        return deletePasskeyKeepingOne(ctx);
      }
    }),
  },
  emailVerification: emailVerificationOptions(emailSender(env)),
  emailAndPassword: {
    ...defaults.emailAndPassword,
    autoSignIn: true,
    enabled: true,
    maxPasswordLength: 128,
    minPasswordLength: 8,
  },
  plugins: [
    // Kept for its columns (`role`, `banned`, `impersonatedBy`): removing it would drop them on the next migration.
    // Its endpoints are refused above; /admin manages the staff role (src/user/staffRoles.ts).
    admin(),
    username(),
    passkey({
      authenticatorSelection: {
        authenticatorAttachment: 'platform',
        residentKey: 'required',
        userVerification: 'required',
      },
      registration: {
        // `/signup` has no session yet, so the account is resolved from the ceremony context.
        afterVerification: async ({ context, ctx, user }) => {
          // Adding a passkey from the account card targets the session user, which already exists.
          if (ctx.context.session?.user?.id) {
            return;
          }

          // Only the step that creates the account is guarded: the passkey ceremony before it costs nothing.
          const incoming = ctx.request ?? request;

          const turnstileEnv = v.parse(
            v.object({
              TURNSTILE_E2E_TOKEN: v.optional(v.string()),
              TURNSTILE_SECRET_KEY: v.optional(v.string()),
            }),
            { ...env },
          );
          const refusal = incoming
            ? await verifyTurnstile(incoming, {
                action: 'signup',
                keys: await turnstileKeys(turnstileEnv, incoming),
                token: incoming.headers.get(TURNSTILE_TOKEN_HEADER) ?? undefined,
              })
            : 'turnstile_required';

          if (refusal) {
            throw new APIError(
              refusal === 'turnstile_unavailable' ? 'SERVICE_UNAVAILABLE' : 'FORBIDDEN',
              {
                code: refusal.toUpperCase(),
                message: 'The human check did not pass. Try again.',
              },
            );
          }

          const { email, name } = readSignUpProfile(context);

          if ((await ctx.context.internalAdapter.findUserByEmail(email))?.user) {
            throw emailTakenError();
          }

          await ctx.context.internalAdapter.createUser(
            { email, emailVerified: false, id: user.id, name },
            { method: 'passkey' },
          );

          const from = emailSender(env);

          if (from) {
            await mailNewAccount({ context: ctx.context, request: incoming }, from, {
              email,
              id: user.id,
            });
          }
        },
        requireSession: false,
        resolveUser: async ({ context, ctx }) => {
          const { email, name } = readSignUpProfile(context);

          if ((await ctx.context.internalAdapter.findUserByEmail(email))?.user) {
            throw emailTakenError();
          }

          return { displayName: email, id: crypto.randomUUID(), name };
        },
      },
      // rpID defaults to the request hostname (Void sets baseURL to the request origin per request). Void also runs
      // this callback at build time to read the schema, with no request and no Cloudflare env, so both are optional.
      origin: request
        ? passkeyOrigins(request.url, v.parse(v.optional(v.string()), env?.AUTH_ORIGINS))
        : undefined,
      rpName: 'xrpeco',
    }),
  ],
  session: {
    ...defaults.session,
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,
    },
  },
  telemetry: { enabled: false },
  // Leaving is the user's right. Without a password the session must be fresh (Better Auth's default), so a passkey
  // sign-in just before deleting is enough; nothing is mailed.
  user: {
    // The admin plugin makes `role` optional. Production D1 and db/schema.ts have it NOT NULL with 'user', so say so
    // here: Void generates the auth schema from this config.
    additionalFields: {
      role: { defaultValue: 'user', input: false, required: true, type: 'string' },
    },
    ...defaults.user,
    deleteUser: {
      beforeDelete: async (user) => {
        if (await (await accountDeletion()).ownsOpenDonationBox(user.id)) {
          throw new APIError('BAD_REQUEST', { code: OWNS_BOXES_CODE, message: OWNS_BOXES_MESSAGE });
        }

        await (await accountDeletion()).handOverClosedBoxes(user.id);
      },
      enabled: true,
    },
  },
}));
