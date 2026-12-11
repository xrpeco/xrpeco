import type { Context, Env } from 'hono';
import { HTTPException } from 'hono/http-exception';
import * as v from 'valibot';
import { type AuthUser, requireAuth } from 'void/auth';
import { env } from 'void/env';

// Sign-up is open, so "signed in" says nothing about who may sign with the server's relief keys. The role sits in the
// column Better Auth's admin plugin adds. An admin grants and removes `staff` on /admin (src/user/staffRoles.ts); the
// `admin` role itself is set only by the D1 update in docs/maintenance.md. Sign-up takes any address without proof, so
// with confirmation on (EMAIL_FROM) a staff or admin account must also own its address.
const staffRole = v.picklist(['admin', 'staff']);

export type StaffRole = v.InferOutput<typeof staffRole>;

/** The account's staff role, whether or not it may act on it yet (`isStaff`); null for every other account. */
export const staffRoleOf = (user: Pick<AuthUser, 'role'>): StaffRole | null =>
  v.is(staffRole, user.role) ? user.role : null;

/** Whether this signed-in account may act as relief and board staff (`requireStaff`). An admin is staff too. */
export const isStaff = (user: Pick<AuthUser, 'emailVerified' | 'role'>) =>
  staffRoleOf(user) !== null && (!env.EMAIL_FROM || user.emailVerified);

/** Whether this signed-in account may manage staff roles and run the demo maintenance actions (`requireAdmin`). */
export const isAdmin = (user: Pick<AuthUser, 'emailVerified' | 'role'>) =>
  user.role === 'admin' && isStaff(user);

const requireRole =
  (allowed: (user: AuthUser) => boolean, error: 'admin_only' | 'staff_only') =>
  <E extends Env & { Variables: { user: AuthUser | null } }>(c: Context<E>) => {
    const user = requireAuth(c);

    if (!allowed(user)) {
      throw new HTTPException(403, { res: c.json({ error }, 403) });
    }

    return user;
  };

/** The signed-in relief staff member; 401 without a session, 403 for any other account. */
export const requireStaff = requireRole(isStaff, 'staff_only');

/** The signed-in admin; 401 without a session, 403 (`admin_only`) for staff and every other account. */
export const requireAdmin = requireRole(isAdmin, 'admin_only');
