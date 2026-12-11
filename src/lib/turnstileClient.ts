import { TURNSTILE_ORIGIN, type TurnstileAction } from './turnstile.ts';

// Cloudflare Turnstile in the browser. The script loads on the first call, not with the page, so the pages that
// never ask pay nothing. A token is single-use and lives 300 seconds, so every call runs its own challenge.
// `interaction-only` shows nothing unless Cloudflare doubts the visitor; then the widget appears in the box the
// caller passes, which sits next to the button it gates, so it is in reading and tab order with that button.

const SCRIPT_URL = `${TURNSTILE_ORIGIN}/turnstile/v0/api.js?render=explicit`;

/** A stalled request fires neither `load` nor `error`; past this the load counts as failed and can be retried. */
const SCRIPT_TIMEOUT_MS = 20_000;

/** Past this a call fails instead of holding its caller (an unanswered challenge). */
const CHALLENGE_TIMEOUT_MS = 60_000;

/** Below this width a `flexible` widget (300 px minimum) would overflow, so it renders `compact` (150 px). */
const FLEXIBLE_MIN_WIDTH = 300;

type RenderOptions = {
  action: TurnstileAction;
  appearance: 'interaction-only';
  callback: (token: string) => void;
  'error-callback': (code: string) => void;
  execution: 'execute';
  language: string;
  sitekey: string;
  size: 'compact' | 'flexible';
  theme: 'auto' | 'dark' | 'light';
  'timeout-callback': () => void;
  'unsupported-callback': () => void;
};

type TurnstileApi = {
  execute: (widgetId: string) => void;
  remove: (widgetId: string) => void;
  render: (container: HTMLElement, options: RenderOptions) => string | null | undefined;
};

declare global {
  // `var`: the script defines a global, which only a `var` declaration types on `globalThis`.
  var turnstile: TurnstileApi | undefined;
}

export class TurnstileError extends Error {
  readonly reason: 'aborted' | 'challenge' | 'no_site_key' | 'script' | 'timeout';

  constructor(reason: TurnstileError['reason']) {
    super(`turnstile_${reason}`);
    this.name = 'TurnstileError';
    this.reason = reason;
  }
}

let scriptLoad: Promise<TurnstileApi> | null = null;

const loadScript = (): Promise<TurnstileApi> => {
  // Already there: a page that loaded the script itself, or a test's stand-in.
  if (globalThis.turnstile) {
    return Promise.resolve(globalThis.turnstile);
  }

  scriptLoad ??= new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script');
    let done = false;

    // A failed or stalled load (offline, blocked, a crawling network) is tried again by the next call. `done` keeps a
    // late event from the abandoned tag from clearing the next call's load.
    const fail = () => {
      if (done) {
        return;
      }

      done = true;
      clearTimeout(timer);
      scriptLoad = null;
      script.remove();
      reject(new TurnstileError('script'));
    };

    const timer = setTimeout(fail, SCRIPT_TIMEOUT_MS);

    script.async = true;
    script.src = SCRIPT_URL;
    script.addEventListener('load', () => {
      if (!globalThis.turnstile) {
        fail();

        return;
      }

      if (!done) {
        done = true;
        clearTimeout(timer);
        resolve(globalThis.turnstile);
      }
    });
    script.addEventListener('error', fail);
    document.head.appendChild(script);
  });

  return scriptLoad;
};

/**
 * A fresh single-use token for `action`, from the site key the server put in the page; rejects with a TurnstileError.
 * `container` is where Cloudflare shows the widget when it asks for a click. Aborting `signal` drops the challenge.
 */
export const getTurnstileToken = async (
  siteKey: string | null,
  action: TurnstileAction,
  container: HTMLElement,
  signal?: AbortSignal,
) => {
  if (!siteKey) {
    throw new TurnstileError('no_site_key');
  }

  const api = await loadScript();

  if (signal?.aborted) {
    throw new TurnstileError('aborted');
  }

  return new Promise<string>((resolve, reject) => {
    let widgetId: string | null | undefined = null;
    let settled = false;

    const finish = (settle: () => void) => {
      if (settled) {
        return;
      }

      settled = true;
      clearTimeout(timer);

      if (widgetId) {
        api.remove(widgetId);
      }

      settle();
    };

    const fail = (reason: TurnstileError['reason']) => () =>
      finish(() => reject(new TurnstileError(reason)));

    const timer = setTimeout(fail('timeout'), CHALLENGE_TIMEOUT_MS);
    const theme = document.documentElement.getAttribute('data-theme');

    widgetId = api.render(container, {
      action,
      appearance: 'interaction-only',
      callback: (token) => finish(() => resolve(token)),
      'error-callback': fail('challenge'),
      execution: 'execute',
      // `html[lang]` is the app's locale (src/lib/LocaleContext.tsx), which may differ from the browser's.
      language: document.documentElement.lang.toLowerCase() || 'auto',
      sitekey: siteKey,
      size: container.clientWidth < FLEXIBLE_MIN_WIDTH ? 'compact' : 'flexible',
      // No `data-theme` means the app follows the OS (src/lib/theme.ts), and `auto` does the same.
      theme: theme === 'eco-dark' ? 'dark' : theme === 'eco' ? 'light' : 'auto',
      'timeout-callback': fail('timeout'),
      'unsupported-callback': fail('challenge'),
    });

    if (!widgetId) {
      fail('script')();

      return;
    }

    // A page that no longer waits (it unmounted, or its effect ran again) removes its widget now, not after
    // CHALLENGE_TIMEOUT_MS.
    signal?.addEventListener('abort', fail('aborted'), { once: true });
    api.execute(widgetId);
  });
};
