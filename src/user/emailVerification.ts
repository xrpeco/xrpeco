import type { AuthContext, BetterAuthOptions } from 'better-auth';
import { APIError, createEmailVerificationToken } from 'better-auth/api';
import type { Context, Env } from 'hono';
import { HTTPException } from 'hono/http-exception';
import { type AuthUser, requireAuth } from 'void/auth';
import { sendEmail } from 'void/email';
import { env } from 'void/env';
import { VERIFIED_CALLBACK } from './verifiedCallback.ts';

// Email confirmation, off unless `EMAIL_FROM` names a sender. Cloudflare Email Sending reaches any address only on
// Workers Paid; on Workers Free it mails verified destination addresses only, which cannot include strangers signing
// up (docs/maintenance.md has what the owner turns on). `void/email` hands mail to the local inbox under `void dev`
// and to `createEmailTestHarness` in tests, so neither needs a key.
// Passkeys stay the only way in: the link marks the address confirmed and never signs anyone in.

const RESEND_COOLDOWN_SECONDS = 60;
export const COOLDOWN_CODE = 'VERIFICATION_EMAIL_COOLDOWN';
export const UNVERIFIED_CODE = 'EMAIL_NOT_VERIFIED';

const LINK_LIFETIME_SECONDS = 60 * 60;

const MAIL = {
  'en-US': {
    body: (url: string) =>
      `Thank you for signing up to xrpeco. Open this link to confirm your email address:\n\n${url}\n\nThe link works for one hour. If you did not sign up, ignore this email.\n\nxrp.eco`,
    subject: 'Confirm your email for xrpeco',
  },
  'ja-JP': {
    body: (url: string) =>
      `xrpeco にご登録いただきありがとうございます。次のリンクを開いて、メールアドレスを確認してください。\n\n${url}\n\nリンクの有効期限は 1 時間です。心当たりがない場合は、このメールを破棄してください。\n\nxrp.eco`,
    subject: 'xrpeco メールアドレスの確認',
  },
  'ko-KR': {
    body: (url: string) =>
      `xrp.eco에 가입해 주셔서 감사합니다. 아래 링크를 열어 이메일 주소를 확인해 주세요.\n\n${url}\n\n링크는 1시간 동안 유효합니다. 가입한 적이 없다면 이 메일을 무시해 주세요.\n\nxrp.eco`,
    subject: 'xrpeco 이메일 주소 확인',
  },
  'vi-VN': {
    body: (url: string) =>
      `Cảm ơn bạn đã đăng ký xrpeco. Hãy mở liên kết sau để xác nhận địa chỉ email của bạn:\n\n${url}\n\nLiên kết có hiệu lực trong một giờ. Nếu bạn không đăng ký, hãy bỏ qua email này.\n\nxrp.eco`,
    subject: 'Xác nhận email cho xrpeco',
  },
  'zh-CN': {
    body: (url: string) =>
      `感谢您注册 xrpeco。请打开以下链接，确认您的电子邮件地址：\n\n${url}\n\n链接在一小时内有效。如果您没有注册，请忽略这封邮件。\n\nxrp.eco`,
    subject: '确认您在 xrpeco 的电子邮件地址',
  },
} as const;

type MailLocale = keyof typeof MAIL;

const MAIL_LOCALES: ReadonlyArray<MailLocale> = ['ja-JP', 'en-US', 'zh-CN', 'ko-KR', 'vi-VN'];

/** The client sends its chosen language as `Accept-Language`; anything else gets the Japanese default. */
const mailLocale = (acceptLanguage: string | null | undefined): MailLocale => {
  for (const tag of (acceptLanguage ?? '').split(',').map((part) => part.split(';')[0].trim())) {
    const found =
      MAIL_LOCALES.find((locale) => locale.toLowerCase() === tag.toLowerCase()) ??
      MAIL_LOCALES.find((locale) => locale.split('-')[0] === tag.split('-')[0].toLowerCase());

    if (found) {
      return found;
    }
  }

  return 'ja-JP';
};

/** The user's name is left out on purpose: a stranger's address can be typed in, and the name would carry their text. */
const deliver = async ({
  from,
  request,
  to,
  url,
}: {
  from: string;
  request: Request | undefined;
  to: string;
  url: string;
}) => {
  const { body, subject } = MAIL[mailLocale(request?.headers.get('accept-language'))];

  // `void dev` also keeps the message in its inbox (/__void/inbox); the terminal line saves opening it.
  if (!import.meta.env.PROD) {
    // eslint-disable-next-line no-console -- development only: the link is a credential, so production never logs it
    console.info(`[email] verification link for ${to}: ${url}`);
  }

  const result = await sendEmail({ from, subject, text: body(url), to });

  if (!result.ok) {
    const reason =
      'error' in result
        ? result.error.code
        : result.deliveries.map((delivery) => (delivery.ok ? 'ok' : delivery.error.code)).join(',');

    throw new APIError('BAD_GATEWAY', {
      code: 'VERIFICATION_EMAIL_FAILED',
      message: `The confirmation email could not be sent (${reason}).`,
    });
  }
};

/**
 * Records a send to `email`; `false` when one went out less than a minute ago. Kept in Better Auth's `verification`
 * table (D1), so every isolate sees it.
 */
// ponytail: read-then-write, so two requests in the same instant can both pass; Better Auth's per-IP limit (3 a
// minute on this path) still caps it. A unique key per minute would close it if mail volume ever matters.
const claimSend = async (context: AuthContext, email: string) => {
  const identifier = `verification-mail:${email.trim().toLowerCase()}`;
  const last = await context.internalAdapter.findVerificationValue(identifier);

  if (last && new Date(last.expiresAt).getTime() > Date.now()) {
    return false;
  }

  await context.internalAdapter.createVerificationValue({
    expiresAt: new Date(Date.now() + RESEND_COOLDOWN_SECONDS * 1000),
    identifier,
    value: 'sent',
  });

  return true;
};

/** Better Auth's `emailVerification` for this sender, or none; it drives `/send-verification-email` and `/verify-email`. */
export const emailVerificationOptions = (
  from: string | undefined,
): BetterAuthOptions['emailVerification'] =>
  from
    ? {
        autoSignInAfterVerification: false,
        expiresIn: LINK_LIFETIME_SECONDS,
        sendOnSignIn: false,
        sendOnSignUp: false,
        sendVerificationEmail: ({ url, user }, request) =>
          deliver({ from, request, to: user.email, url }),
      }
    : undefined;

/**
 * Mails the link to a passkey account just created. A failed send is logged, not thrown: the account and its passkey
 * already exist, and the owner can send the link again from /verify-email.
 */
export const mailNewAccount = async (
  { context, request }: { context: AuthContext; request?: Request },
  from: string,
  user: { email: string; id: string },
) => {
  try {
    // Only starts the resend cooldown. This account was never mailed, so it gets its link even while the address
    // is still cooling down from an earlier account.
    await claimSend(context, user.email);

    const token = await createEmailVerificationToken(
      context.secret,
      user.email,
      undefined,
      LINK_LIFETIME_SECONDS,
      { userId: user.id },
    );

    await deliver({
      from,
      request,
      to: user.email,
      url: `${context.baseURL}/verify-email?token=${token}&callbackURL=${encodeURIComponent(VERIFIED_CALLBACK)}`,
    });
  } catch (error) {
    // eslint-disable-next-line no-console -- the only trace that a new account got no confirmation email
    console.error('[email] the confirmation email for a new account was not sent', error);
  }
};

/** The `/send-verification-email` guard: the account owner only, and one mail a minute per address. */
export const holdResend = async (
  context: AuthContext,
  session: { user: { email: string } } | null,
) => {
  if (!session) {
    throw new APIError('UNAUTHORIZED', {
      code: 'SIGN_IN_REQUIRED',
      message: 'Sign in to send the confirmation email again.',
    });
  }

  if (!(await claimSend(context, session.user.email))) {
    throw new APIError('TOO_MANY_REQUESTS', {
      code: COOLDOWN_CODE,
      message: `Wait ${RESEND_COOLDOWN_SECONDS} seconds before sending another confirmation email.`,
    });
  }
};

/**
 * The signed-in user, refused with 403 while their address is unconfirmed and confirmation is on. Guards what spends
 * the deploy's paid accounts: IPFS pinning on Pinata (`POST /api/ipfs`).
 */
export const requireVerifiedEmail = <E extends Env & { Variables: { user: AuthUser | null } }>(
  c: Context<E>,
) => {
  const user = requireAuth(c);

  if (env.EMAIL_FROM && !user.emailVerified) {
    throw new HTTPException(403, {
      res: Response.json({ error: UNVERIFIED_CODE }, { status: 403 }),
    });
  }

  return user;
};
