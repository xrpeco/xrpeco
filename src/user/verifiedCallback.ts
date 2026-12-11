/**
 * Where a confirmation link lands (`pages/verify-email.tsx`); Better Auth appends `error=TOKEN_EXPIRED` or
 * `error=INVALID_TOKEN` when it refuses the link. Its own module so the page does not pull in the server code.
 */
export const VERIFIED_CALLBACK = '/verify-email?verified=1';
