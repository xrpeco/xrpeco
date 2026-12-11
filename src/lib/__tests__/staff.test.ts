import { Hono } from 'hono';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import type { AuthUser } from 'void/auth';
import { partialFake } from '../../test/fakes.ts';
import { requireStaff, staffRoleOf } from '../staff.ts';

const { env } = vi.hoisted(() => ({
  // SAFETY: tests assign a sender string; the guard reads it as an optional string.
  env: { EMAIL_FROM: undefined as string | undefined },
}));

vi.mock('void/env', () => ({ env }));

type Account = Pick<AuthUser, 'emailVerified' | 'id' | 'role'>;

const appAs = (user: Account) =>
  new Hono<{ Variables: { user: Account } }>()
    .use(async (c, next) => {
      c.set('user', user);
      await next();
    })
    .get('/staff', (c) =>
      // SAFETY: the guard reads only `c.get('user')` and `c.json`; the fake user carries the fields it checks.
      c.json({ id: requireStaff(partialFake<typeof c, Parameters<typeof requireStaff>[0]>(c)).id }),
    );

const asking = (user: Account) => appAs(user).request('/staff');

beforeEach(() => {
  env.EMAIL_FROM = 'xrp.eco <noreply@mail.xrp.eco>';
});

// Sign-up takes any address without proof, so an attacker can register the organizer's address first; handing the
// role to "the account with this email" would then hand it to them. With confirmation on, staff must own the address.
test('with email confirmation on, a staff account whose address is unconfirmed is refused', async () => {
  const res = await asking({ emailVerified: false, id: 'u1', role: 'staff' });

  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'staff_only' });
});

test.each(['staff', 'admin'])('a confirmed %s account passes', async (role) => {
  expect((await asking({ emailVerified: true, id: 'u1', role })).status).toBe(200);
});

test('an ordinary account is refused whether or not it is confirmed', async () => {
  expect((await asking({ emailVerified: true, id: 'u1', role: 'user' })).status).toBe(403);
});

test('without EMAIL_FROM, the staff role alone passes', async () => {
  env.EMAIL_FROM = undefined;

  expect((await asking({ emailVerified: false, id: 'u1', role: 'staff' })).status).toBe(200);
});

// /account shows the role card from this: a near-miss value in the role column must not read as staff.
test('only the exact staff and admin roles are staff roles', () => {
  expect(
    ['staff', 'admin', 'Staff', 'user', '', null].map((role) => staffRoleOf({ role })),
  ).toEqual(['staff', 'admin', null, null, null, null]);
});
