import { Link, useRouter, useShared } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { CheckCircle2, Fingerprint, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { useQueryState } from 'nuqs';
import { useActionState, useId, useState } from 'react';
import { maxUserNameLength, minUserNameLength } from '../src/fate/userNameLimits.ts';
import cx from '../src/lib/cx.tsx';
import type { SharedData } from '../src/lib/shared.ts';
import { TURNSTILE_TOKEN_HEADER } from '../src/lib/turnstile.ts';
import { AsyncButton } from '../src/ui/Button.tsx';
import EcoMark from '../src/ui/EcoMark.tsx';
import Input from '../src/ui/Input.tsx';
import Section from '../src/ui/Section.tsx';
import AuthClient from '../src/user/AuthClient.ts';
import HumanCheck, { humanCheckFailure } from '../src/user/HumanCheck.tsx';
import { supportsPasskeys } from '../src/user/passkeyError.ts';
import PasskeyFailureAlert from '../src/user/PasskeyFailureAlert.tsx';
import {
  afterSignUpPath,
  isHumanCheckError,
  type SignUpFailure,
  signUpEmailOk,
  signUpFailureFor,
  signUpNameOk,
} from '../src/user/signUp.ts';
import { readWallet } from '../src/xrpl/walletStore.ts';

const attachmentClass = (active: boolean) =>
  cx(
    'flex min-h-11 items-center gap-2 rounded-field border px-3 py-2 text-left text-xs transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
    active
      ? 'border-primary bg-primary/10 font-semibold text-base-content'
      : 'border-base-300 bg-base-100 text-base-content/75 hover:border-primary/50',
  );

const SignUpIntro = ({ canSubmit }: { canSubmit: boolean }) => (
  <div className="flex flex-col gap-4">
    <span className="flex items-center gap-2.5 font-display text-lg font-semibold">
      <EcoMark className="size-10 shrink-0 text-secondary" />
      <fbt desc="Sign up: organizer account label">xrpeco organizer account</fbt>
    </span>
    <h1 className="font-display text-2xl leading-snug font-semibold tracking-tight sm:text-3xl">
      <fbt desc="Sign up: headline">Create your account</fbt>
    </h1>
    <p className="text-sm leading-relaxed text-base-content/75">
      <fbt desc="Sign up: no password needed">
        You need an email address, a name and a passkey. The passkey (Face ID, Touch ID,
        fingerprint, a phone or a security key) is the only way to sign in: there is no password and
        no recovery by email.
      </fbt>
    </p>
    <ul className="steps steps-vertical text-xs max-lg:hidden">
      <li className={cx('step', canSubmit ? 'step-primary' : 'step-neutral')}>
        <span className="text-left">
          <fbt desc="Sign up step 1">1. Enter your email and name</fbt>
        </span>
      </li>
      <li className={cx('step', canSubmit && 'step-primary')}>
        <span className="text-left">
          <fbt desc="Sign up step 2">2. Register with this device’s biometrics (passkey)</fbt>
        </span>
      </li>
      <li className="step">
        <span className="text-left">
          <fbt desc="Sign up step 3">3. Open donation boxes and report spending for free</fbt>
        </span>
      </li>
    </ul>
  </div>
);

const PasskeyTypeChooser = ({
  attachment,
  setAttachment,
}: {
  attachment: 'platform' | 'cross-platform';
  setAttachment: (attachment: 'platform' | 'cross-platform') => void;
}) => (
  <div
    aria-label={fbs('Passkey type', 'Sign up: passkey type heading')}
    className="flex flex-col gap-2 rounded-field border border-base-300 bg-base-200/40 p-3"
    role="group"
  >
    <p aria-hidden className="text-xs font-semibold text-base-content">
      <fbt desc="Sign up: passkey type heading">Passkey type</fbt>
    </p>
    <div className="grid gap-2 sm:grid-cols-2">
      <button
        aria-pressed={attachment === 'platform'}
        className={attachmentClass(attachment === 'platform')}
        onClick={() => setAttachment('platform')}
        type="button"
      >
        <Fingerprint aria-hidden className="size-4 shrink-0 text-primary" />
        <span>
          <fbt desc="Sign up: platform passkey option">This device’s biometrics (recommended)</fbt>
          <span className="block text-[11px] font-normal opacity-90">
            <fbt desc="Sign up: platform passkey examples">Face ID / Touch ID / fingerprint</fbt>
          </span>
        </span>
      </button>
      <button
        aria-pressed={attachment === 'cross-platform'}
        className={attachmentClass(attachment === 'cross-platform')}
        onClick={() => setAttachment('cross-platform')}
        type="button"
      >
        <KeyRound aria-hidden className="size-4 shrink-0 text-base-content/70" />
        <span>
          <fbt desc="Sign up: cross-platform passkey option">Another device / security key</fbt>
          <span className="block text-[11px] font-normal opacity-90">
            <fbt desc="Sign up: cross-platform passkey examples">Phone QR / USB key</fbt>
          </span>
        </span>
      </button>
    </div>
  </div>
);

const SignUpFailureAlert = ({
  emailTakenId,
  failure,
}: {
  emailTakenId: string;
  failure: SignUpFailure | null;
}) =>
  failure === 'email-taken' ? (
    <div className="alert alert-soft py-2 text-sm alert-error" id={emailTakenId} role="alert">
      <fbt desc="Sign up: email already registered">
        An account with this email already exists. Sign in with your passkey instead.
      </fbt>
    </div>
  ) : failure === 'human-check' ? (
    <div className="alert alert-soft py-2 text-sm alert-error" role="alert">
      {humanCheckFailure()}
    </div>
  ) : failure === 'cancelled' ? (
    <div className="alert alert-soft py-2 text-sm alert-warning" role="alert">
      <fbt desc="Sign up: passkey ceremony cancelled">
        No passkey was created. Try again and allow the passkey prompt.
      </fbt>
    </div>
  ) : (
    <PasskeyFailureAlert failure={failure} />
  );

export default function SignUpPage() {
  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [attachment, setAttachment] = useState<'platform' | 'cross-platform'>('platform');
  const [failure, setFailure] = useState<SignUpFailure | null>(null);
  const router = useRouter();
  const { emailVerification, turnstileSiteKey } = useShared<SharedData>();
  const { locale } = useLocaleContext();
  const [next] = useQueryState('next');
  const emailNoteId = useId();
  const emailTakenId = useId();
  const nameRuleId = useId();
  const humanCheckId = useId();

  const trimmedName = name.trim();
  const nameOk = signUpNameOk(name);
  const emailOk = signUpEmailOk(email);
  const canSubmit = emailOk && nameOk;
  // A Turnstile token, asked for as soon as the page opens; HumanCheck renews it before its five minutes run out.
  const [humanToken, setHumanToken] = useState<string | null>(null);
  // Bumped to start a new check (and a new HumanCheck) after the server refused a token.
  const [challenge, setChallenge] = useState(0);

  const [, signUpAction] = useActionState(async () => {
    setFailure(null);

    if (!supportsPasskeys()) {
      setFailure('unsupported');

      return null;
    }

    // Prefer this device's built-in biometric authenticator (Face ID / Touch ID / fingerprint / Windows Hello).
    const result = await AuthClient.passkey.addPasskey({
      authenticatorAttachment: attachment,
      context: JSON.stringify({ email: email.trim(), name: trimmedName }),
      createSession: true,
      // The token was fetched while the form was filled in, so the passkey prompt still has the click's permission.
      // The confirmation email is written in the page's language (src/user/emailVerification.ts).
      fetchOptions: {
        headers: { 'accept-language': locale, [TURNSTILE_TOKEN_HEADER]: humanToken ?? '' },
      },
    });

    if (result?.error) {
      const code = 'code' in result.error ? result.error.code : undefined;

      if (isHumanCheckError(code)) {
        // A token works once: ask for a new one, and say why nothing happened.
        setFailure('human-check');
        setHumanToken(null);
        setChallenge((count) => count + 1);

        return null;
      }

      setFailure(signUpFailureFor(code));

      return null;
    }

    router.flushAll();
    void router.visit(afterSignUpPath(emailVerification, next, readWallet() !== null), {
      replace: true,
    });

    return null;
  }, null);

  return (
    <Section center className="min-h-[70vh] max-w-5xl">
      <div className="card w-full overflow-hidden border-base-300 bg-base-100 shadow-xl card-border lg:card-side">
        <div className="flex min-w-0 flex-col justify-between gap-6 border-b border-base-300 bg-base-200/70 p-6 sm:p-8 lg:w-5/12 lg:border-r lg:border-b-0">
          <SignUpIntro canSubmit={canSubmit} />
          <div className="rounded-field border border-base-300 bg-base-100/80 p-3 text-xs leading-relaxed text-base-content/75">
            <p className="flex items-center gap-1.5 font-semibold text-base-content">
              <ShieldCheck aria-hidden className="size-4 text-success" />
              <fbt desc="Sign up: free features need no account">
                Donating, safety check-ins, and the board are free and need no account
              </fbt>
            </p>
            <p className="mt-1">
              <fbt desc="Sign up: who needs an account">
                Accounts are for organizers who open and run donation boxes. Donating and evacuation
                or safety reports stay free without one.
              </fbt>
            </p>
          </div>
        </div>

        <div className="card-body flex min-w-0 flex-col justify-start gap-5 p-6 sm:p-8 lg:w-7/12">
          <form action={signUpAction} className="flex min-w-0 flex-col gap-4">
            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="Login: email label">Email</fbt>
              </legend>
              <Input
                aria-describedby={
                  failure === 'email-taken' ? `${emailNoteId} ${emailTakenId}` : emailNoteId
                }
                aria-invalid={failure === 'email-taken' || undefined}
                aria-label={fbs('Email', 'Login: email label')}
                autoComplete="email"
                name="email"
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.jp"
                required
                type="email"
                value={email}
              />
              <p className="label text-xs whitespace-normal text-base-content/70" id={emailNoteId}>
                <fbt desc="Sign up: email use note">
                  One account per address. You sign in with the passkey, not with this address. We
                  never send marketing email.
                </fbt>
              </p>
            </fieldset>

            <fieldset className="fieldset">
              <legend className="fieldset-legend">
                <fbt desc="Sign up: name label">Name</fbt>
              </legend>
              <Input
                aria-describedby={nameRuleId}
                aria-label={fbs('Name', 'Sign up: name label')}
                autoComplete="name"
                maxLength={maxUserNameLength}
                name="name"
                onChange={(e) => setName(e.target.value)}
                placeholder={fbs('e.g. Taro Yamada / Relief team', 'Sign up: name placeholder')}
                required
                value={name}
              />
              <p className="label flex items-center justify-between text-xs" id={nameRuleId}>
                <span>
                  <fbt desc="Sign up: name rule">
                    Between <fbt:param name="min">{minUserNameLength}</fbt:param> and{' '}
                    <fbt:param name="max">{maxUserNameLength}</fbt:param> characters.
                  </fbt>
                </span>
                {nameOk ? (
                  <span className="inline-flex items-center gap-1 text-success">
                    <CheckCircle2 aria-hidden className="size-3.5" />
                    <fbt desc="Sign up: name is valid">Looks good</fbt>
                  </span>
                ) : null}
              </p>
            </fieldset>

            <PasskeyTypeChooser attachment={attachment} setAttachment={setAttachment} />

            <SignUpFailureAlert emailTakenId={emailTakenId} failure={failure} />

            <HumanCheck
              action="signup"
              id={humanCheckId}
              key={challenge}
              onToken={setHumanToken}
              siteKey={turnstileSiteKey}
            />

            {/* Waiting on the check only: `aria-disabled` keeps the button in the Tab order, so its description says
                why. The click is dropped here; daisyUI greys it out and ignores the pointer. */}
            <AsyncButton
              aria-describedby={humanToken === null ? humanCheckId : undefined}
              aria-disabled={humanToken === null || undefined}
              className="h-auto min-h-11 w-full gap-2 py-2.5 whitespace-normal"
              disabled={!canSubmit}
              onClick={(event) => {
                if (humanToken === null) {
                  event.preventDefault();
                }
              }}
              type="submit"
            >
              {attachment === 'platform' ? (
                <Fingerprint aria-hidden className="size-5 shrink-0" />
              ) : (
                <Smartphone aria-hidden className="size-5 shrink-0" />
              )}
              {attachment === 'platform' ? (
                <fbt desc="Button to sign up with a passkey">Create account with a passkey</fbt>
              ) : (
                <fbt desc="Button to sign up with another device or security key">
                  Create account with another device or security key
                </fbt>
              )}
            </AsyncButton>
          </form>

          <p className="text-center text-sm wrap-break-word text-base-content/70">
            <fbt desc="Sign up: sign in hint">Already have an account?</fbt>{' '}
            <Link
              className="link font-medium text-base-content"
              href={next ? `/login?next=${encodeURIComponent(next)}` : '/login'}
            >
              <fbt desc="Sign up: link to sign in">Sign in</fbt>
            </Link>
          </p>
        </div>
      </div>
    </Section>
  );
}
