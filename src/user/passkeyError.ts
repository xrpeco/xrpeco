export type PasskeyFailure =
  | 'cancelled'
  | 'failed'
  | 'unknown-passkey'
  | 'unsupported'
  | 'wrong-site';

/**
 * WebAuthn reports a dismissed prompt and a missing credential as the same cancellation. The passkey client also
 * reports a browser without WebAuthn as `AUTH_CANCELLED`, so callers check `supportsPasskeys()` first.
 * `PASSKEY_NOT_FOUND` is a passkey of this site that no account holds: the OS offers the wallet's own passkey
 * (src/xrpl/wallet.ts) at sign-in too, and a passkey removed on /account stays in the OS.
 */
export const passkeyFailure = (code: string | undefined): PasskeyFailure =>
  code === 'AUTH_CANCELLED' || code === 'ERROR_CEREMONY_ABORTED'
    ? 'cancelled'
    : code === 'ERROR_INVALID_DOMAIN' || code === 'ERROR_INVALID_RP_ID'
      ? 'wrong-site'
      : code === 'PASSKEY_NOT_FOUND'
        ? 'unknown-passkey'
        : 'failed';

export const supportsPasskeys = () =>
  typeof window !== 'undefined' && 'PublicKeyCredential' in window;
