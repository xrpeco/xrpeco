import { Link } from '@void/react';
import { ShieldCheck } from 'lucide-react';
import type { StaffRole } from '../lib/staff.ts';
import Card from '../ui/Card.tsx';

type StaffState = { active: boolean; role: StaffRole; waitingForOthers: number };

/** What the account's staff role lets it do (docs/accounts.md). An active admin also gets the link to /admin. */
export default function StaffCard({ active, role, waitingForOthers }: StaffState) {
  return (
    <Card title={<fbt desc="Account: staff role card heading">Your role</fbt>}>
      <p className="flex items-center gap-2 text-sm">
        <ShieldCheck aria-hidden className="size-4 text-primary" />
        <span className="badge badge-soft badge-primary">
          {role === 'admin' ? (
            <fbt desc="Account: role badge for an administrator">Administrator</fbt>
          ) : (
            <fbt desc="Account: role badge for relief staff">Relief staff</fbt>
          )}
        </span>
      </p>
      <p className="text-sm text-base-content/70">
        <fbt desc="Account: what the staff role allows">
          On the relief page you can issue eligibility credentials and lock donor escrows with the
          server’s demo keys. Once the issuer needs two signatures, a different staff member
          approves each credential you ask for.
        </fbt>
      </p>
      {role === 'admin' ? (
        <div className="alert alert-soft text-sm alert-warning" role="note">
          <fbt desc="Account: the administrator role is wider than staff work needs">
            The administrator role reaches more than relief work needs. Keep it only while you need
            it.
          </fbt>
        </div>
      ) : null}
      {active ? (
        <p className="text-sm">
          <Link className="link font-medium" href="/relief">
            {waitingForOthers > 0 ? (
              <fbt desc="Account: link to relief; the param is how many requests wait for this staff member's approval">
                <fbt:plural count={waitingForOthers} many="requests wait" showCount="yes">
                  request waits
                </fbt:plural>{' '}
                for your approval
              </fbt>
            ) : (
              <fbt desc="Account: link to the relief page for staff">Open the relief page</fbt>
            )}
          </Link>
        </p>
      ) : null}
      {active && role === 'admin' ? (
        <p className="text-sm">
          <Link className="link font-medium" href="/admin">
            <fbt desc="Account: link for an administrator to the page that manages staff roles">
              Manage staff roles
            </fbt>
          </Link>
        </p>
      ) : null}
      {active ? null : (
        // The page's own banner above links to /verify-email; this says what is held back until then.
        <div className="alert alert-soft text-sm alert-warning" role="alert">
          <fbt desc="Account: a staff role does not count until the email address is confirmed">
            Your role counts only once your email address is confirmed.
          </fbt>
        </div>
      )}
    </Card>
  );
}
