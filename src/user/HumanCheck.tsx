import { fbs } from 'fbtee';
import { RefreshCw, TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { preconnect } from 'react-dom';
import cx from '../lib/cx.tsx';
import { TURNSTILE_ORIGIN, type TurnstileAction } from '../lib/turnstile.ts';
import { getTurnstileToken, TurnstileError } from '../lib/turnstileClient.ts';

/** A token lives 300 s. Renewed at 240 s, the one a passkey prompt sends still has a minute left. */
const RENEW_AFTER_MS = 240_000;

/** What to say when the human check fails; a new check runs when the person presses the button again. */
export const humanCheckFailure = (error?: unknown) =>
  error instanceof TurnstileError && error.reason === 'script'
    ? fbs(
        'The human check could not load. Check your connection, or allow challenges.cloudflare.com in your content blocker.',
        'Human check: the Cloudflare Turnstile script did not load',
      )
    : fbs('The human check did not pass. Try again.', 'Human check: it failed');

// Turnstile for a form whose button needs a token before the click (a passkey prompt must run inside the click, so
// the token cannot be fetched then). Placed right above that button: the widget shows here when Cloudflare wants a
// click, and so does the reason the button is still disabled. `id` names it for the button's `aria-describedby`.
export default function HumanCheck({
  action,
  id,
  onToken,
  siteKey,
}: {
  action: TurnstileAction;
  id: string;
  /** Keep it stable (a state setter): a new function each render restarts the challenge. */
  onToken: (token: string | null) => void;
  siteKey: string | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const statusLine = useRef<HTMLParagraphElement>(null);
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<'checking' | 'ready' | { failure: string }>('checking');

  preconnect(TURNSTILE_ORIGIN);

  // react-doctor-disable-next-line react-doctor/effect-needs-cleanup -- the cleanup below aborts the challenge and clears `renew`, the timer set inside the promise
  useEffect(() => {
    const controller = new AbortController();
    let renew: ReturnType<typeof setTimeout> | undefined;

    getTurnstileToken(siteKey, action, box.current!, controller.signal).then(
      (token) => {
        if (controller.signal.aborted) {
          return;
        }

        setStatus('ready');
        onToken(token);
        // The current token stays in use until the new one arrives, so the button never goes dark for this.
        renew = setTimeout(() => setAttempt((count) => count + 1), RENEW_AFTER_MS);
      },
      (error: unknown) => {
        if (!controller.signal.aborted) {
          setStatus({ failure: humanCheckFailure(error) });
          onToken(null);
        }
      },
    );

    return () => {
      controller.abort();
      clearTimeout(renew);
    };
  }, [action, attempt, onToken, siteKey]);

  return (
    // No gap: once the token is in, the empty box and the empty status line take no room above the button.
    <div className="flex flex-col" id={id}>
      <div ref={box} />
      {typeof status === 'object' ? (
        <div className="mt-2 alert alert-soft py-2 text-sm alert-warning" role="alert">
          <TriangleAlert aria-hidden className="size-5 shrink-0 self-start" />
          {/* The button goes under the message: beside it, a 360 px screen pushes it out of the box. */}
          <div className="flex flex-col items-start gap-2">
            <span>{status.failure}</span>
            <button
              className="btn btn-outline btn-sm"
              onClick={() => {
                setStatus('checking');
                setAttempt((count) => count + 1);
                // The button goes with the alert: focus waits on the line that says the check runs again.
                statusLine.current?.focus();
              }}
              type="button"
            >
              <RefreshCw aria-hidden className="size-4" />
              <fbt desc="Try again button">Try again</fbt>
            </button>
          </div>
        </div>
      ) : null}
      {/* Always mounted, so a screen reader hears its text change; a live region added with its text is often missed. */}
      <p
        className={cx(
          'flex items-center gap-2 text-xs text-base-content/70 focus:outline-none',
          status === 'checking' && 'mt-2',
        )}
        ref={statusLine}
        role="status"
        tabIndex={-1}
      >
        {status === 'checking' ? (
          <>
            <span aria-hidden className="loading loading-xs loading-spinner" />
            <fbt desc="Human check: running, the sign-up button waits for it">
              Running the human check…
            </fbt>
          </>
        ) : null}
      </p>
    </div>
  );
}
