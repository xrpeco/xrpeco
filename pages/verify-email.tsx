import { Link, useRouter, useShared } from '@void/react';
import { fbs, useLocaleContext } from 'fbtee';
import { MailCheck } from 'lucide-react';
import { useQueryState } from 'nuqs';
import { useEffect, useState } from 'react';
import type { SharedData } from '../src/lib/shared.ts';
import { AsyncButton, buttonClasses } from '../src/ui/Button.tsx';
import Card from '../src/ui/Card.tsx';
import ErrorText from '../src/ui/ErrorText.tsx';
import Section from '../src/ui/Section.tsx';
import AuthClient from '../src/user/AuthClient.ts';
import { safeNext } from '../src/user/next.ts';
import { VERIFIED_CALLBACK } from '../src/user/verifiedCallback.ts';
import {
  isEmailConfirmed,
  needsSessionRefresh,
  type ResendResult,
  resendResult,
} from '../src/user/verifyEmail.ts';

const Resend = ({ email }: { email: string }) => {
  const { locale } = useLocaleContext();
  const [result, setResult] = useState<ResendResult | null>(null);

  return (
    <div className="flex flex-col items-start gap-2">
      <AsyncButton
        action={async () => {
          const { error } = await AuthClient.sendVerificationEmail({
            callbackURL: VERIFIED_CALLBACK,
            email,
            fetchOptions: { headers: { 'accept-language': locale } },
          });

          setResult(resendResult(error));
        }}
        variant="outline"
      >
        <fbt desc="Confirm email: resend button">Send the link again</fbt>
      </AsyncButton>
      {result === 'sent' ? (
        <p className="text-sm text-base-content/75" role="status">
          <fbt desc="Confirm email: the link was sent again">Sent. Check your inbox.</fbt>
        </p>
      ) : result === 'wait' ? (
        <p className="text-sm text-base-content/75" role="status">
          <fbt desc="Confirm email: resend is rate limited">
            A link was sent less than a minute ago. Wait a moment, then try again.
          </fbt>
        </p>
      ) : result === 'failed' ? (
        <ErrorText
          error={fbs(
            'The email could not be sent. Try again later.',
            'Confirm email: sending failed',
          )}
        />
      ) : null}
    </div>
  );
};

export default function VerifyEmailPage() {
  const { auth, emailVerification } = useShared<SharedData>();
  const router = useRouter();
  const [verified] = useQueryState('verified');
  const [error] = useQueryState('error');
  const [next] = useQueryState('next');
  const user = auth.user;
  const confirmed = isEmailConfirmed(user, verified, error);

  // The link updated the account, but the session cookie keeps the old copy for up to five minutes.
  useEffect(() => {
    if (needsSessionRefresh(user, verified, error)) {
      void AuthClient.getSession({ query: { disableCookieCache: true } }).then(() => {
        router.flushAll();
        void router.refresh();
      });
    }
  }, [verified, error, user, router]);

  const continueLink = (
    <Link
      className={buttonClasses({ variant: confirmed ? 'default' : 'ghost' })}
      href={safeNext(next)}
    >
      <fbt desc="Confirm email: continue to the site">Continue</fbt>
    </Link>
  );

  return (
    <Section center className="min-h-[60vh] max-w-xl">
      <Card
        title={
          <span className="flex items-center gap-2">
            <MailCheck aria-hidden className="size-6 text-secondary" />
            <fbt desc="Confirm email: heading">Confirm your email</fbt>
          </span>
        }
      >
        {!emailVerification ? (
          <p className="text-sm leading-relaxed text-base-content/75">
            <fbt desc="Confirm email: the feature is off">
              This site does not send confirmation emails. There is nothing to do here.
            </fbt>
          </p>
        ) : error ? (
          <div className="alert alert-soft text-sm alert-error" role="alert">
            {error === 'TOKEN_EXPIRED' ? (
              <fbt desc="Confirm email: the link expired">
                This link has expired. Links work for one hour; send a new one.
              </fbt>
            ) : (
              <fbt desc="Confirm email: the link is invalid">
                This link is not valid. Open the newest link we sent, or send a new one.
              </fbt>
            )}
          </div>
        ) : confirmed ? (
          <div className="alert alert-soft text-sm alert-success" role="status">
            <fbt desc="Confirm email: done">Your email address is confirmed.</fbt>
          </div>
        ) : user ? (
          <p className="text-sm leading-relaxed text-base-content/75">
            <fbt desc="Confirm email: link sent">
              We sent a link to <fbt:param name="email">{user.email}</fbt:param>. Open it within one
              hour to confirm your address. Until then, pinning records to IPFS is unavailable.
            </fbt>
          </p>
        ) : null}
        {emailVerification && !confirmed ? (
          user ? (
            <Resend email={user.email} />
          ) : (
            <p className="text-sm leading-relaxed text-base-content/75">
              <Link className="link font-medium" href="/login?next=/verify-email">
                <fbt desc="Confirm email: sign in to resend">Sign in to send a new link.</fbt>
              </Link>
            </p>
          )
        ) : null}
        <div className="flex flex-wrap justify-end gap-2 pt-1">{continueLink}</div>
      </Card>
    </Section>
  );
}
