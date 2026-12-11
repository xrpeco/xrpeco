import * as v from 'valibot';
import { defineHandler } from 'void';
import { requireAdmin } from '../../src/lib/staff.ts';
import { findAccount, grantableRole, setStaffRole } from '../../src/user/staffRoles.ts';

export const getQuery = v.object({
  find: v.pipe(v.string(), v.trim(), v.nonEmpty(), v.maxLength(254)),
});

/** Admin: the account with this id or email address, to grant or remove `staff`. */
export const GET = defineHandler.withValidator({ query: getQuery })(async (c, { query }) => {
  requireAdmin(c);

  return c.json({ account: await findAccount(query.find) });
});

export const putBody = v.object({
  role: grantableRole,
  userId: v.pipe(v.string(), v.nonEmpty(), v.maxLength(64)),
});

const refusals = {
  locked: [409, 'role_locked'],
  missing: [404, 'no_such_account'],
  self: [409, 'own_role'],
} as const;

/** Admin: set another account's role to `staff` or `user`; each change is logged in `role_change`. */
export const PUT = defineHandler.withValidator({ body: putBody })(async (c, { body }) => {
  const admin = requireAdmin(c);
  const outcome = await setStaffRole(admin.id, body.userId, body.role);

  if (outcome === 'changed' || outcome === 'unchanged') {
    return c.json({ changed: outcome === 'changed' });
  }

  const [status, error] = refusals[outcome];

  return c.json({ error }, status);
});
