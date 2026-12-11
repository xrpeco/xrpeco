import type { RouteUrl } from 'void/routes';
import { maxUserNameLength, minUserNameLength } from '../fate/userNameLimits.ts';
import { safeNext } from './next.ts';
import { type PasskeyFailure, passkeyFailure } from './passkeyError.ts';

export type SignUpFailure = PasskeyFailure | 'email-taken' | 'human-check';

export function signUpEmailOk(email: string): boolean {
  return Boolean(email.trim()) && email.includes('@');
}

export function signUpNameOk(name: string): boolean {
  const length = name.trim().length;

  return length >= minUserNameLength && length <= maxUserNameLength;
}

export function isHumanCheckError(code: string | undefined): boolean {
  return code?.startsWith('TURNSTILE_') === true;
}

export function signUpFailureFor(code: string | undefined): SignUpFailure {
  return code === 'PASSKEY_EMAIL_TAKEN' ? 'email-taken' : passkeyFailure(code);
}

// A new account opens boxes from a wallet, so one without a wallet on this device makes it first and then goes on.
export function afterSignUpPath(
  emailVerification: boolean,
  next: Parameters<typeof safeNext>[0],
  hasWallet: boolean,
): RouteUrl {
  const after: RouteUrl = hasWallet
    ? safeNext(next)
    : `/wallet?next=${encodeURIComponent(safeNext(next))}`;

  return emailVerification ? `/verify-email?next=${encodeURIComponent(after)}` : after;
}
