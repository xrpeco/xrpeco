import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { testUtils } from 'better-auth/plugins';
import { type Handler, Hono } from 'hono';
import * as v from 'valibot';
import { beforeEach, expect, test, vi } from 'vite-plus/test';
import { authContext } from 'void/auth';
import authConfig from '../../../auth.ts';
import schema from '../../../db/schema.ts';
import { loader } from '../../../pages/admin.server.ts';
import { POST as demoPost } from '../../../routes/api/relief-demo.ts';
import { GET, PUT } from '../../../routes/api/staff-roles.ts';
import { partialFake } from '../../test/fakes.ts';
import { authSchema, clearTables, db } from '../../test/sqliteDb.ts';

const { env } = vi.hoisted(() => ({
  // SAFETY: tests assign a sender string; the guard reads it as an optional string.
  env: { EMAIL_FROM: undefined as string | undefined },
}));

vi.mock('void/db', () => import('../../test/voidDb.ts'));

vi.mock('void/env', () => ({ env }));

type Account = { emailVerified: boolean; id: string; role: string };

const ADMIN: Account = { emailVerified: true, id: 'admin-1', role: 'admin' };
const STAFF: Account = { emailVerified: true, id: 'staff-1', role: 'staff' };

const addAccount = ({ emailVerified, id, role }: Account) =>
  db.insert(schema.user).values({
    createdAt: new Date(),
    email: `${id}@example.test`,
    emailVerified,
    id,
    name: id,
    role,
    updatedAt: new Date(),
  });

const roleOf = async (id: string) =>
  (
    await db.query.user.findFirst({
      columns: { role: true },
      where: (row, { eq }) => eq(row.id, id),
    })
  )?.role;

const logRows = () =>
  db
    .select({
      actorId: schema.roleChange.actorId,
      after: schema.roleChange.after,
      before: schema.roleChange.before,
      targetId: schema.roleChange.targetId,
    })
    .from(schema.roleChange)
    .orderBy(schema.roleChange.at);

// A bare Hono app with the session user set the way Void's auth middleware sets it.
// SAFETY: the routes read only `c.get('user')`, the validated input and `c.json`.
const appAs = (user: Account | null) =>
  new Hono<{ Variables: { user: Account | null } }>()
    .use(async (c, next) => {
      c.set('user', user);
      await next();
    })
    .get('/api/staff-roles', partialFake<typeof GET, Handler>(GET))
    .put('/api/staff-roles', partialFake<typeof PUT, Handler>(PUT));

const setRole = (as: Account | null, userId: string, role: string) =>
  appAs(as).request('/api/staff-roles', {
    body: JSON.stringify({ role, userId }),
    headers: { 'content-type': 'application/json' },
    method: 'PUT',
  });

beforeEach(async () => {
  env.EMAIL_FROM = undefined;
  clearTables('role_change', 'session', 'account', 'user');
  await addAccount(ADMIN);
  await addAccount(STAFF);
  await addAccount({ emailVerified: true, id: 'resident-1', role: 'user' });
});

test('an admin gives an account the staff role and takes it away, and each change is logged', async () => {
  expect((await setRole(ADMIN, 'resident-1', 'staff')).status).toBe(200);
  expect(await roleOf('resident-1')).toBe('staff');

  expect((await setRole(ADMIN, 'resident-1', 'user')).status).toBe(200);
  expect(await roleOf('resident-1')).toBe('user');

  expect(await logRows()).toEqual([
    { actorId: 'admin-1', after: 'staff', before: 'user', targetId: 'resident-1' },
    { actorId: 'admin-1', after: 'user', before: 'staff', targetId: 'resident-1' },
  ]);
});

test('setting the role an account already has changes nothing and logs nothing', async () => {
  const res = await setRole(ADMIN, 'staff-1', 'staff');

  expect(await res.json()).toEqual({ changed: false });
  expect(await logRows()).toEqual([]);
});

test('staff cannot grant roles or look accounts up', async () => {
  const put = await setRole(STAFF, 'resident-1', 'staff');
  const get = await appAs(STAFF).request('/api/staff-roles?find=resident-1');

  expect(put.status).toBe(403);
  expect(await put.json()).toEqual({ error: 'admin_only' });
  expect(get.status).toBe(403);
  expect(await roleOf('resident-1')).toBe('user');
  expect(await logRows()).toEqual([]);
});

test('without a sign-in a role change is refused', async () => {
  expect((await setRole(null, 'resident-1', 'staff')).status).toBe(401);
  expect(await roleOf('resident-1')).toBe('user');
});

test('with email confirmation on, an admin whose address is unconfirmed cannot grant roles', async () => {
  env.EMAIL_FROM = 'xrp.eco <noreply@mail.xrp.eco>';
  const unconfirmed = { ...ADMIN, emailVerified: false };

  expect((await setRole(unconfirmed, 'resident-1', 'staff')).status).toBe(403);
  expect(await roleOf('resident-1')).toBe('user');
});

test('an admin cannot change their own role or another admin’s', async () => {
  await addAccount({ emailVerified: true, id: 'admin-2', role: 'admin' });

  const own = await setRole(ADMIN, 'admin-1', 'user');
  const other = await setRole(ADMIN, 'admin-2', 'user');

  expect(own.status).toBe(409);
  expect(await own.json()).toEqual({ error: 'own_role' });
  expect(other.status).toBe(409);
  expect(await other.json()).toEqual({ error: 'role_locked' });
  expect(await roleOf('admin-1')).toBe('admin');
  expect(await roleOf('admin-2')).toBe('admin');
  expect(await logRows()).toEqual([]);
});

test('the admin role cannot be handed out through the route', async () => {
  const res = await setRole(ADMIN, 'resident-1', 'admin');

  expect(res.status).toBe(400);
  expect(await roleOf('resident-1')).toBe('user');
});

test('an unknown account id is a 404', async () => {
  const res = await setRole(ADMIN, 'nobody', 'staff');

  expect(res.status).toBe(404);
  expect(await logRows()).toEqual([]);
});

// `prod-seed` with `undo` deletes rows, and every demo action spends from the demo accounts.
test('relief staff cannot run the demo maintenance actions', async () => {
  const res = await new Hono<{ Variables: { user: Account } }>()
    .use(async (c, next) => {
      c.set('user', STAFF);
      await next();
    })
    .post('/api/relief-demo', partialFake<typeof demoPost, Handler>(demoPost))
    .request('/api/relief-demo', {
      body: JSON.stringify({ action: 'prod-seed', undo: true }),
      headers: { 'content-type': 'application/json' },
      method: 'POST',
    });

  expect(res.status).toBe(403);
  expect(await res.json()).toEqual({ error: 'admin_only' });
});

test('an admin finds an account by its id or by its email address in any case', async () => {
  const byId = await appAs(ADMIN).request('/api/staff-roles?find=resident-1');
  const byEmail = await appAs(ADMIN).request('/api/staff-roles?find=Resident-1@Example.test');
  const resident = {
    email: 'resident-1@example.test',
    emailVerified: true,
    id: 'resident-1',
    name: 'resident-1',
    role: 'user',
  };

  expect(await byId.json()).toEqual({ account: resident });
  expect(await byEmail.json()).toEqual({ account: resident });
});

type AuthStore = Parameters<typeof authContext.run>[0];

// Void calls the loader inside its auth context; the test sets that context the same way.
// SAFETY: the loader reads only the session user's id, role and emailVerified, and answers with props, a redirect or
// `c.notFound()`.
const page = partialFake<typeof loader, Handler>(loader);

const openAdminPage = (user: Account | null) =>
  new Hono()
    .get('/admin', (c, next) =>
      authContext.run(partialFake<object, AuthStore>({ state: null, user }), async () => {
        const answer: unknown = await page(c, next);

        return v.is(v.instance(Response), answer) ? answer : c.json(answer);
      }),
    )
    .request('/admin');

test('the admin page lists staff and the role log for an admin, and is not found for staff', async () => {
  await setRole(ADMIN, 'resident-1', 'staff');

  const asAdmin = await openAdminPage(ADMIN);
  const asStaff = await openAdminPage(STAFF);

  expect(asAdmin.status).toBe(200);
  expect(await asAdmin.json()).toMatchObject({
    changes: [{ actor: 'admin-1', after: 'staff', before: 'user', target: 'resident-1' }],
    staff: [{ id: 'admin-1' }, { id: 'resident-1' }, { id: 'staff-1' }],
  });
  expect(asStaff.status).toBe(404);
});

const ORIGIN = 'http://localhost:5173';

const makeAuth = () => {
  const options = authConfig({
    defaults: {},
    dialect: 'sqlite',
    env: {},
    request: new Request(ORIGIN),
  });

  return betterAuth({
    ...options,
    baseURL: ORIGIN,
    database: drizzleAdapter(db, { provider: 'sqlite', schema: authSchema }),
    plugins: [...(options.plugins ?? []), testUtils()],
    secret: 'a-test-secret-that-is-long-enough-for-better-auth',
  });
};

// The admin plugin stays for its columns; its endpoints would let an admin act as a passkey-only resident.
test.each([
  ['/admin/impersonate-user', { userId: 'resident-1' }],
  ['/admin/set-user-password', { newPassword: 'a-new-password-1', userId: 'resident-1' }],
  ['/admin/set-role', { role: 'staff', userId: 'resident-1' }],
])('an admin session cannot call %s', async (path, body) => {
  const auth = makeAuth();
  const { headers } = await (await auth.$context).test.login({ userId: 'admin-1' });
  headers.set('content-type', 'application/json');
  headers.set('origin', ORIGIN);

  const res = await auth.handler(
    new Request(`${ORIGIN}/api/auth${path}`, {
      body: JSON.stringify(body),
      headers,
      method: 'POST',
    }),
  );

  expect(res.status).toBe(404);
  expect(await roleOf('resident-1')).toBe('user');
  expect(await db.$count(schema.session, undefined)).toBe(1);
  expect(await db.$count(schema.account, undefined)).toBe(0);
});
