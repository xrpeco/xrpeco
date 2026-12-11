import { defineHandler, defineHead, type InferProps } from 'void';
import { getUser } from 'void/auth';
import { db, eq } from 'void/db';
import { campaign } from '../db/schema.ts';
import { isStaff, staffRoleOf } from '../src/lib/staff.ts';
import { openCosigns } from '../src/relief/cosign.ts';

export type Props = InferProps<typeof loader>;

export const loader = defineHandler(async (c) => {
  const user = getUser();

  if (!user) {
    return c.redirect('/login?next=/account');
  }

  const role = staffRoleOf(user);
  const active = isStaff(user);

  // An open box stops the account from being deleted; a closed one stays public after it (src/user/accountDeletion.ts).
  const [rows, waiting] = await Promise.all([
    db
      .select({ closedAt: campaign.closedAt, id: campaign.id, title: campaign.title })
      .from(campaign)
      .where(eq(campaign.ownerId, user.id)),
    active ? openCosigns() : [],
  ]);

  return {
    boxes: rows.map(({ closedAt, id, title }) => ({ closed: closedAt !== null, id, title })),
    // Only what this account may act on: the requests themselves stay behind GET /api/relief-cosign.
    staff: role && {
      active,
      role,
      waitingForOthers: waiting.filter((row) => row.createdBy !== user.id).length,
    },
  };
});

export const head = defineHead(() => ({ title: 'Account' }));
