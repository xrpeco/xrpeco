import { useRouter } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { type FormEvent, useState } from 'react';
import * as v from 'valibot';
import { errorBody, httpStatusText } from '../src/lib/formatError.ts';
import useTask from '../src/lib/useTask.ts';
import { Button } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Input from '../src/ui/Input.tsx';
import Section from '../src/ui/Section.tsx';
import type { GrantableRole } from '../src/user/staffRoles.ts';
import type { Props } from './admin.server.ts';

const account = v.object({
  email: v.string(),
  emailVerified: v.boolean(),
  id: v.string(),
  name: v.string(),
  role: v.string(),
});

type Account = v.InferOutput<typeof account>;

const refusalText = (error: string | undefined, status: number) =>
  error === 'own_role'
    ? fbs('You cannot change your own role.', 'Admin: an admin tried to change their own role')
    : error === 'role_locked'
      ? fbs(
          'This account is an administrator. That role is changed only in the database.',
          'Admin: the target account is an administrator and cannot be changed here',
        )
      : error === 'no_such_account'
        ? fbs('No account has this ID.', 'Admin: the account to change does not exist')
        : fbs(
            ['Could not change the role. ', fbs.param('reason', httpStatusText(status))],
            'Admin: the server refused a role change; the param says why and what to do',
          );

const RoleBadge = ({ role }: { role: string }) =>
  role === 'admin' ? (
    <span className="badge badge-soft badge-sm badge-primary">
      <fbt desc="Account: role badge for an administrator">Administrator</fbt>
    </span>
  ) : role === 'staff' ? (
    <span className="badge badge-soft badge-sm badge-primary">
      <fbt desc="Account: role badge for relief staff">Relief staff</fbt>
    </span>
  ) : null;

const AccountLine = ({ entry }: { entry: Account }) => (
  <div className="flex min-w-0 flex-col gap-1">
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-medium">{entry.name}</span>
      <RoleBadge role={entry.role} />
      {entry.emailVerified ? null : (
        <span className="badge badge-soft badge-sm badge-warning">
          <fbt desc="Admin: the account's email address is not confirmed">Email not confirmed</fbt>
        </span>
      )}
    </div>
    <span className="text-sm break-all text-base-content/70">{entry.email}</span>
    <span className="font-mono text-xs break-all text-base-content/60">{entry.id}</span>
  </div>
);

/** The one button that changes this account, or nothing when /admin cannot change it. */
const RoleButton = ({
  entry,
  onSet,
  pending,
  selfId,
}: {
  entry: Account;
  onSet: (userId: string, role: GrantableRole) => void;
  pending: boolean;
  selfId: string;
}) =>
  entry.id === selfId || entry.role === 'admin' ? null : entry.role === 'staff' ? (
    <Button disabled={pending} onClick={() => onSet(entry.id, 'user')} size="sm" variant="outline">
      <fbt desc="Admin: button to take the staff role away from an account">Remove staff</fbt>
    </Button>
  ) : (
    <Button disabled={pending} onClick={() => onSet(entry.id, 'staff')} size="sm">
      <fbt desc="Admin: button to give an account the staff role">Make staff</fbt>
    </Button>
  );

const lookUp = (query: string) =>
  fetch(`/api/staff-roles?find=${encodeURIComponent(query)}`).then(async (response) => {
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    return v.parse(v.object({ account: v.nullable(account) }), await response.json()).account;
  });

export default function AdminPage({ changes, selfId, staff }: Props) {
  const router = useRouter();
  const { locale } = useLocaleContext();
  const { error, pending, run } = useTask();
  const [find, setFind] = useState('');
  const [found, setFound] = useState<Account | null | undefined>(undefined);

  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    run(async () => setFound(await lookUp(find)));
  };

  const setRole = (userId: string, role: GrantableRole) =>
    run(async () => {
      const response = await fetch('/api/staff-roles', {
        body: JSON.stringify({ role, userId }),
        headers: { 'content-type': 'application/json' },
        method: 'PUT',
      });

      if (!response.ok) {
        const body = v.safeParse(errorBody, await response.json().catch(() => null));

        throw new Error(refusalText(body.success ? body.output.error : undefined, response.status));
      }

      if (found?.id === userId) {
        setFound(await lookUp(userId));
      }

      await router.refresh();
    });

  return (
    <Section
      className="max-w-3xl"
      lead={
        <fbt desc="Admin page lead">
          Give the staff role to an account, or take it away. Every change is logged below. A change
          reaches the account within 5 minutes.
        </fbt>
      }
      title={<fbt desc="Admin page heading">Staff roles</fbt>}
    >
      <ErrorText error={error} />
      <Card
        title={<fbt desc="Admin: heading of the card that finds an account">Find an account</fbt>}
      >
        <p className="text-sm text-base-content/70">
          <fbt desc="Admin: how to find the account to give the staff role">
            Ask the person for the account ID on their Account page. An email address proves nothing
            until it is confirmed.
          </fbt>
        </p>
        <form className="flex flex-col gap-2 sm:flex-row" onSubmit={search}>
          <Input
            aria-label={fbs(
              'Account ID or email address',
              'Admin: label of the account search field',
            )}
            maxLength={254}
            onChange={(event) => setFind(event.target.value)}
            placeholder={fbs(
              'Account ID or email address',
              'Admin: label of the account search field',
            )}
            required
            value={find}
          />
          <Button disabled={pending} type="submit">
            <fbt desc="Admin: button that looks up an account">Find</fbt>
          </Button>
        </form>
        {found === null ? (
          <p className="text-sm" role="status">
            <fbt desc="Admin: no account matches the search">No account matches.</fbt>
          </p>
        ) : found ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-box border border-base-300 p-3">
            <AccountLine entry={found} />
            <RoleButton entry={found} onSet={setRole} pending={pending} selfId={selfId} />
          </div>
        ) : null}
      </Card>
      <Card
        title={
          <fbt desc="Admin: heading of the list of staff and admin accounts">
            Staff and administrators
          </fbt>
        }
      >
        <ul className="list rounded-box border border-base-300">
          {staff.map((entry) => (
            <li
              className="list-row flex flex-wrap items-center justify-between gap-2"
              key={entry.id}
            >
              <AccountLine entry={entry} />
              <RoleButton entry={entry} onSet={setRole} pending={pending} selfId={selfId} />
            </li>
          ))}
        </ul>
      </Card>
      <Card title={<fbt desc="Admin: heading of the role change log">Role changes</fbt>}>
        {changes.length === 0 ? (
          <p className="text-sm text-base-content/70">
            <fbt desc="Admin: the role change log is empty">No role has been changed here yet.</fbt>
          </p>
        ) : (
          <ul className="list rounded-box border border-base-300">
            {changes.map((change) => (
              <li
                className="list-row flex flex-col gap-1 text-sm"
                key={`${change.at}:${change.targetId}`}
              >
                <span className="text-xs text-base-content/60">
                  {new Date(change.at).toLocaleString(locale, {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </span>
                <span>
                  <fbt desc="Admin: one role change; who changed whose role, and from what to what">
                    <fbt:param name="actor">{change.actor ?? change.actorId}</fbt:param> changed{' '}
                    <fbt:param name="target">{change.target ?? change.targetId}</fbt:param> from{' '}
                    <fbt:param name="before">
                      <code>{change.before}</code>
                    </fbt:param>{' '}
                    to{' '}
                    <fbt:param name="after">
                      <code>{change.after}</code>
                    </fbt:param>
                  </fbt>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Section>
  );
}
