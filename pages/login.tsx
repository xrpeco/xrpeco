import { Link, useRouter } from '@void/react';
import { fbs } from 'fbtee';
import { Fingerprint } from 'lucide-react';
import { useQueryState } from 'nuqs';
import { useActionState, useId, useState } from 'react';
import useOnline from '../src/lib/useOnline.ts';
import { AsyncButton } from '../src/ui/Button.tsx';
import EcoMark from '../src/ui/EcoMark.tsx';
import Input from '../src/ui/Input.tsx';
import Section from '../src/ui/Section.tsx';
import AuthClient from '../src/user/AuthClient.ts';
import { safeNext } from '../src/user/next.ts';
import { type PasskeyFailure, passkeyFailure, supportsPasskeys } from '../src/user/passkeyError.ts';
import PasskeyFailureAlert from '../src/user/PasskeyFailureAlert.tsx';

export default function LoginPage() {
  const online = useOnline();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const failedId = useId();
  const [failed, setFailed] = useState(false);
  const [passkeyFailed, setPasskeyFailed] = useState<PasskeyFailure | null>(null);
  const router = useRouter();
  // `/new` redirects here with `?next=/new` and `/signup` passes its `next` on; signing in returns there.
  const [next] = useQueryState('next');

  const [, signInAction] = useActionState(async () => {
    setFailed(false);
    await AuthClient.signIn.email(
      {
        email,
        password,
      },
      {
        onError: () => setFailed(true),
        onSuccess: () => {
          router.flushAll();
          void router.visit(safeNext(next), { replace: true });
        },
      },
    );

    return null;
  }, null);

  const [, passkeyAction] = useActionState(async () => {
    setFailed(false);
    setPasskeyFailed(null);

    if (!supportsPasskeys()) {
      setPasskeyFailed('unsupported');

      return null;
    }

    const result = await AuthClient.signIn.passkey();

    if (result?.error) {
      setPasskeyFailed(passkeyFailure('code' in result.error ? result.error.code : undefined));

      return null;
    }

    router.flushAll();
    void router.visit(safeNext(next), { replace: true });

    return null;
  }, null);

  return (
    <Section center className="min-h-[70vh] max-w-5xl">
      <div className="card w-full overflow-hidden border-base-300 bg-base-100 shadow-xl card-border lg:card-side">
        <div className="hidden min-w-0 flex-col justify-between gap-10 border-r border-base-300 bg-base-200 p-10 lg:flex lg:w-1/2">
          <div className="flex min-w-0 flex-col gap-6">
            <span className="flex items-center gap-3 font-display text-xl font-semibold tracking-tight">
              <EcoMark className="size-10 shrink-0 text-secondary" />
              xrpeco
            </span>
            <p className="font-display text-3xl leading-snug tracking-tight text-balance break-words xl:text-4xl">
              <fbt desc="Login: organizer headline">Open a donation box anyone can audit.</fbt>
            </p>
            <p className="max-w-sm text-sm leading-relaxed break-words text-base-content/70">
              <fbt desc="Login: organizer explanation">
                Organizers sign in to open campaigns. Donors, evacuees, and shops only need a
                wallet.
              </fbt>
            </p>
          </div>
          <p className="font-mono text-xs tracking-[0.3em] text-base-content/70">回向 · EKŌ</p>
        </div>
        <div className="card-body min-w-0 justify-center p-6 sm:p-10 lg:w-1/2 lg:p-12">
          <div className="flex min-w-0 flex-col gap-6">
            <div className="flex min-w-0 flex-col gap-1.5">
              <h1 className="font-display text-3xl leading-tight tracking-tight break-words sm:text-4xl">
                <fbt desc="Login: headline, shown to returning and first-time visitors alike">
                  Sign in
                </fbt>
              </h1>
              <p className="text-sm break-words text-base-content/70">
                <fbt desc="Login: subtitle">Sign in to open and run campaigns.</fbt>
              </p>
            </div>

            <div className="flex flex-col gap-2">
              <AsyncButton
                action={passkeyAction}
                className="h-auto min-h-11 w-full gap-2 py-2.5 whitespace-normal"
                type="button"
              >
                <Fingerprint aria-hidden className="size-5 shrink-0" />
                <fbt desc="Button to sign in with a passkey">Sign in with a passkey</fbt>
              </AsyncButton>
              {passkeyFailed === 'cancelled' ? (
                <p
                  className="text-xs leading-relaxed break-words text-base-content/70"
                  role="status"
                >
                  <fbt desc="Passkey sign in: no passkey or cancelled">
                    No passkey was used. If this device has none yet, create an account with a
                    passkey instead.
                  </fbt>
                </p>
              ) : (
                <PasskeyFailureAlert failure={passkeyFailed} />
              )}
            </div>

            <div className="divider my-0" />
            <div className="-mt-3 flex flex-col gap-1">
              <p className="text-center text-xs font-semibold tracking-widest text-balance uppercase">
                <fbt desc="Login: divider before email and password sign in">
                  or sign in with a password (sample accounts only)
                </fbt>
              </p>
              <p className="text-xs leading-relaxed break-words text-base-content/70">
                <fbt desc="Login: accounts made on the sign-up page have no password">
                  Accounts made on the sign-up page have no password. They sign in with a passkey
                  above.
                </fbt>
              </p>
            </div>

            <form action={signInAction} className="flex min-w-0 flex-col gap-3">
              <fieldset className="fieldset">
                <legend className="fieldset-legend">
                  <fbt desc="Login: email label">Email</fbt>
                </legend>
                <Input
                  aria-describedby={failed ? failedId : undefined}
                  aria-invalid={failed || undefined}
                  aria-label={fbs('Email', 'Login: email label')}
                  autoComplete="email"
                  name="email"
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="you@example.jp"
                  type="email"
                  value={email}
                />
              </fieldset>
              <fieldset className="fieldset">
                <legend className="fieldset-legend">
                  <fbt desc="Login: password label">Password</fbt>
                </legend>
                <Input
                  aria-describedby={failed ? failedId : undefined}
                  aria-invalid={failed || undefined}
                  aria-label={fbs('Password', 'Login: password label')}
                  autoComplete="current-password"
                  name="password"
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={fbs('password', 'login: placeholder')}
                  type="password"
                  value={password}
                />
              </fieldset>
              {failed ? (
                <div
                  className="alert alert-soft py-2 text-sm alert-error"
                  id={failedId}
                  role="alert"
                >
                  <fbt desc="Login: wrong email or password">
                    The email or password is incorrect. Check what you entered and try again.
                  </fbt>
                </div>
              ) : null}
              <AsyncButton
                className="mt-1 h-auto min-h-11 w-full py-2 whitespace-normal"
                disabled={!online}
                type="submit"
                variant="outline"
              >
                <fbt desc="Sign in button">Sign in</fbt>
              </AsyncButton>
              {online ? null : (
                <p className="text-xs text-base-content/70">
                  <fbt desc="Offline: signing in needs a connection">
                    You are offline. Signing in needs a connection.
                  </fbt>
                </p>
              )}
            </form>
            <p className="text-center text-sm break-words text-base-content/70">
              <fbt desc="Login: sign up hint">No account yet?</fbt>{' '}
              <Link
                className="inline-flex min-h-11 link items-center font-medium text-base-content"
                href={next ? `/signup?next=${encodeURIComponent(next)}` : '/signup'}
              >
                <fbt desc="Login: link to sign up with a passkey">Create one with a passkey</fbt>
              </Link>
            </p>
          </div>
        </div>
      </div>
    </Section>
  );
}
