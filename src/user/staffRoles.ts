import { alias } from 'drizzle-orm/sqlite-core';
import * as v from 'valibot';
import { and, db, desc, eq, inArray, ne, or, sql } from 'void/db';
import { roleChange, user } from '../../db/schema.ts';

/** The roles /admin hands out. `admin` is not one: it is set only by the D1 update in docs/maintenance.md. */
export const GRANTABLE_ROLES = ['staff', 'user'] as const;

export const grantableRole = v.picklist(GRANTABLE_ROLES);

export type GrantableRole = v.InferOutput<typeof grantableRole>;

const RECENT_CHANGES = 50;

const accountColumns = {
  email: user.email,
  emailVerified: user.emailVerified,
  id: user.id,
  name: user.name,
  role: user.role,
};

/** Every account that holds `staff` or `admin`, admins first. */
export const listStaff = () =>
  db
    .select(accountColumns)
    .from(user)
    .where(inArray(user.role, ['admin', 'staff']))
    .orderBy(user.role, user.name);

/** The account with this id or (case-insensitive) email address, if any. */
export const findAccount = async (find: string) =>
  (
    await db
      .select(accountColumns)
      .from(user)
      .where(or(eq(user.id, find), eq(user.email, find.trim().toLowerCase())))
      .limit(1)
  )[0] ?? null;

const actor = alias(user, 'actor');
const target = alias(user, 'target');

/** The newest role changes; a name is null once its account is deleted. */
export const recentRoleChanges = () =>
  db
    .select({
      actor: actor.name,
      actorId: roleChange.actorId,
      after: roleChange.after,
      at: roleChange.at,
      before: roleChange.before,
      target: target.name,
      targetId: roleChange.targetId,
    })
    .from(roleChange)
    .leftJoin(actor, eq(actor.id, roleChange.actorId))
    .leftJoin(target, eq(target.id, roleChange.targetId))
    .orderBy(desc(roleChange.at))
    .limit(RECENT_CHANGES);

export type RoleChangeOutcome = 'changed' | 'locked' | 'missing' | 'self' | 'unchanged';

/**
 * Sets another account's role to `staff` or `user` and logs it. An admin cannot change their own role, and an account
 * whose role is neither (an admin) is left alone, so one admin cannot demote another here.
 */
export const setStaffRole = async (
  actorId: string,
  targetId: string,
  role: GrantableRole,
): Promise<RoleChangeOutcome> => {
  if (actorId === targetId) {
    return 'self';
  }

  const [current] = await db
    .select({ role: user.role })
    .from(user)
    .where(eq(user.id, targetId))
    .limit(1);

  if (!current) {
    return 'missing';
  }

  if (!v.is(grantableRole, current.role)) {
    return 'locked';
  }

  if (current.role === role) {
    return 'unchanged';
  }

  const changeable = and(eq(user.id, targetId), inArray(user.role, GRANTABLE_ROLES));

  // The log row reads the role before the change inside the same atomic batch, so a change racing this one cannot
  // leave a row that disagrees with the column, and a role that is already `role` adds no row.
  await db.batch([
    db.insert(roleChange).select(
      db
        .select({
          actorId: sql<string>`${actorId}`.as('actorId'),
          after: sql<string>`${role}`.as('after'),
          at: sql<number>`${Date.now()}`.as('at'),
          before: user.role,
          id: sql<string>`${crypto.randomUUID()}`.as('id'),
          targetId: user.id,
        })
        .from(user)
        .where(and(changeable, ne(user.role, role))),
    ),
    db.update(user).set({ role, updatedAt: new Date() }).where(changeable),
  ]);

  return 'changed';
};
