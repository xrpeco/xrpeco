// Better Auth carries `code` in the error body, so the account page can tell the refusals apart in any language.
// Kept apart from accountDeletion.ts, which reads the database: the page imports these, and with them it would
// take drizzle-orm into the browser.
export const OWNS_BOXES_CODE = 'OWNS_DONATION_BOX';
export const LAST_PASSKEY_CODE = 'LAST_PASSKEY';

export const OWNS_BOXES_MESSAGE =
  'This account owns a donation box that is still open. Close the box first; a closed box stays public.';

export const LAST_PASSKEY_MESSAGE =
  'This is your only passkey. Add another one first, or you could no longer sign in.';
