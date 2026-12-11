import { Home, RefreshCw, TriangleAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { formatFriendlyError } from '../lib/formatError.ts';
import { OFFLINE_PATHS } from '../lib/offlinePaths.ts';
import useOnline from '../lib/useOnline.ts';

// Same words as the menu, so no new strings; these are the pages the Service Worker has saved.
const offlineLabels: Record<(typeof OFFLINE_PATHS)[number], () => ReactNode> = {
  '/anpi': () => <fbt desc="Nav: report or check safety">Safety check</fbt>,
  '/board': () => <fbt desc="Nav: bulletin board">Board</fbt>,
  '/contacts': () => <fbt desc="Nav: contacts">Contacts</fbt>,
  '/disaster': () => <fbt desc="Nav: disaster information">Disaster info</fbt>,
  '/map': () => <fbt desc="Nav: disaster map">Map</fbt>,
  '/news': () => <fbt desc="Nav: official disaster alerts and news">Alerts</fbt>,
  '/pay': () => <fbt desc="Nav: pay">Pay</fbt>,
  '/proxy': () => <fbt desc="Nav: act for someone without a phone">Proxy</fbt>,
  '/receive': () => <fbt desc="Nav: receive">Receive</fbt>,
  '/wallet': () => <fbt desc="Nav: wallet">Wallet</fbt>,
};

// Named `ErrorView` so it does not hide the global `Error` used in the check below.
export default function ErrorView({ error }: { error: unknown }) {
  const online = useOnline();

  const normalized = error instanceof Error ? error : String(error ?? '');

  const friendly = formatFriendlyError(normalized);

  const rawDetail =
    error instanceof Error && import.meta.env.DEV && error.stack
      ? error.stack
      : String(error ?? '');

  return (
    <div
      className="card mx-auto w-full max-w-xl border-error/30 bg-base-100 shadow-sm card-border"
      role="alert"
    >
      <div className="card-body gap-4">
        <div className="alert alert-soft alert-error">
          <TriangleAlert aria-hidden className="size-5 shrink-0" />
          <div className="flex flex-col gap-0.5">
            <h2 className="font-display text-lg leading-tight font-semibold tracking-tight">
              {online ? (
                <fbt desc="Error: Error">Error</fbt>
              ) : (
                <fbt desc="Error: heading when offline">
                  You are offline. Reload when the connection is back.
                </fbt>
              )}
            </h2>
            <p className="text-xs opacity-90">{friendly}</p>
          </div>
        </div>
        {rawDetail && rawDetail !== friendly ? (
          <details className="rounded-field border border-base-300 bg-base-200/40 px-3 py-2 text-xs">
            <summary className="cursor-pointer font-medium text-base-content/75">
              <fbt desc="Error: toggle that reveals the raw technical error">
                Show technical details
              </fbt>
            </summary>
            <code className="mt-2 block max-h-56 overflow-auto font-mono text-[11px] leading-relaxed break-words whitespace-pre-wrap text-base-content/75">
              {rawDetail}
            </code>
          </details>
        ) : null}
        {!online ? (
          <div className="flex flex-col gap-2 text-sm">
            <p className="text-base-content/80">
              <fbt desc="Error: offline pages hint">
                These pages still open without a connection:
              </fbt>
            </p>
            {/* Plain links: offline, only a full document load lets the Service Worker answer with the saved page. */}
            <ul className="flex flex-wrap gap-2">
              {OFFLINE_PATHS.map((path) => (
                <li key={path}>
                  <a className="btn btn-outline btn-sm" href={path}>
                    {offlineLabels[path]()}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div className="card-actions flex-wrap gap-2 pt-1">
          <button
            className="btn btn-outline btn-error btn-sm"
            onClick={() => window.location.reload()}
            type="button"
          >
            <RefreshCw aria-hidden className="size-4" />
            <fbt desc="Try again button">Try again</fbt>
          </button>
          <a className="btn btn-ghost btn-sm" href="/">
            <Home aria-hidden className="size-4" />
            <fbt desc="Error: home link">Home</fbt>
          </a>
        </div>
      </div>
    </div>
  );
}
