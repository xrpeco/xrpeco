export type ResendResult = 'failed' | 'sent' | 'wait';

// Mirrors the page's state: the account says verified, or the link brought us here without an error.
export function isEmailConfirmed(
  user: { emailVerified: boolean } | null | undefined,
  verified: string | null,
  error: string | null,
): boolean {
  return Boolean(user?.emailVerified) || (verified !== null && !error);
}

// The link updated the account, but the session still holds the old copy, so we must refetch it.
export function needsSessionRefresh(
  user: { emailVerified: boolean } | null | undefined,
  verified: string | null,
  error: string | null,
): boolean {
  return verified !== null && !error && user !== null && user !== undefined && !user.emailVerified;
}

export function resendResult(error: { status: number } | null): ResendResult {
  if (!error) {
    return 'sent';
  }

  return error.status === 429 ? 'wait' : 'failed';
}
