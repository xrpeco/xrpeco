import { defineHandler, defineHead, type InferProps } from 'void';
import { getUser } from 'void/auth';
import { isAdmin } from '../src/lib/staff.ts';
import { listStaff, recentRoleChanges } from '../src/user/staffRoles.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const user = getUser();

  if (!user) {
    return c.redirect('/login?next=/admin');
  }

  // Staff and everyone else see no admin page at all; /api/staff-roles refuses them too.
  if (!isAdmin(user)) {
    return c.notFound();
  }

  const [staff, changes] = await Promise.all([listStaff(), recentRoleChanges()]);

  return {
    changes: changes.map(({ at, ...change }) => ({ ...change, at: at.getTime() })),
    selfId: user.id,
    staff,
  };
});

export const head = defineHead(() => ({ title: 'Admin' }));
