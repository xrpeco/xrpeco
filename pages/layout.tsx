import '../src/App.css';
import { useNavigation, useRouter, useShared } from '@void/react';
import { fbs } from 'fbtee';
import { ReactNode, Suspense, useEffect, useRef, useState } from 'react';
import { ErrorBoundary } from 'react-error-boundary';
import AgentFab from '../src/agent/AgentFab.tsx';
import EcoFateClient from '../src/fate/client.tsx';
import cx from '../src/lib/cx.tsx';
import LocaleContext from '../src/lib/LocaleContext.tsx';
import { NuqsAdapter } from '../src/lib/nuqs.ts';
import type { SharedData } from '../src/lib/shared.ts';
import { drawerId, drawerPanelId } from '../src/lib/theme.ts';
import useOutboxFlush from '../src/lib/useOutboxFlush.ts';
import AppMenu from '../src/ui/AppMenu.tsx';
import ConfirmHost from '../src/ui/ConfirmHost.tsx';
import Dock from '../src/ui/Dock.tsx';
import ErrorView from '../src/ui/Error.tsx';
import focusPageStart, { focusAfterNavigation } from '../src/ui/focusPageStart.ts';
import Footer from '../src/ui/Footer.tsx';
import Header from '../src/ui/Header.tsx';
import Section from '../src/ui/Section.tsx';
import UpdatePrompt from '../src/ui/UpdatePrompt.tsx';

// Fades in after 200 ms: a page that streams in sooner replaces it before it was ever seen, instead of flashing it.
// A progress bar, not a live region: it appears already saying "Loading…", which a live region would only add as noise.
const Thinking = () => (
  <Section className="transition-opacity delay-200 duration-300 starting:opacity-0">
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-3 text-sm font-medium text-base-content/70">
        <progress
          aria-label={fbs('Loading…', 'Loading screen text')}
          className="progress w-12 progress-primary"
        />
        <span aria-hidden>
          <fbt desc="Loading screen text">Loading…</fbt>
        </span>
      </div>
      <div aria-hidden className="flex flex-col gap-2">
        <div className="h-8 w-56 skeleton" />
        <div className="h-4 w-80 max-w-full skeleton" />
      </div>
      <div aria-hidden className="grid gap-6 lg:grid-cols-2">
        <div className="card border-base-300 bg-base-100 shadow-sm card-border">
          <div className="h-44 w-full skeleton rounded-b-none" />
          <div className="card-body gap-3">
            <div className="h-5 w-2/3 skeleton" />
            <div className="h-4 w-full skeleton" />
            <div className="h-4 w-5/6 skeleton" />
          </div>
        </div>
        <div className="card hidden border-base-300 bg-base-100 shadow-sm card-border lg:flex">
          <div className="h-44 w-full skeleton rounded-b-none" />
          <div className="card-body gap-3">
            <div className="h-5 w-1/2 skeleton" />
            <div className="h-4 w-full skeleton" />
            <div className="h-4 w-4/5 skeleton" />
          </div>
        </div>
      </div>
    </div>
  </Section>
);

const OutboxFlush = () => {
  useOutboxFlush();

  return null;
};

// A client navigation keeps the old page on screen until the next one is ready, which on a weak signal takes seconds.
// The bar says one is on its way. It fades in only after 200 ms, so a quick navigation shows nothing.
const NavProgress = () => {
  const { state } = useNavigation();

  return state === 'loading' ? (
    <progress
      aria-label={fbs('Loading…', 'Loading screen text')}
      className="progress fixed inset-x-0 top-[env(safe-area-inset-top)] z-70 h-1 rounded-none transition-opacity delay-200 duration-300 starting:opacity-0 print:hidden"
    />
  ) : null;
};

// After a client navigation, focus moves to the new page's heading: a screen reader reads where it landed, and Tab
// goes on from the page instead of from the header, dock or footer link that was pressed. A page that took focus
// itself (a search box) keeps it, and a link to an anchor (/#boxes) keeps the browser's own scroll and focus.
const useFocusPageHeading = (path: string) => {
  const shown = useRef(path);

  useEffect(() => {
    const navigated = shown.current !== path;
    shown.current = path;
    focusAfterNavigation(document.getElementById('main'), {
      hash: window.location.hash,
      navigated,
    });
  }, [path]);
};

// pages/*.server.ts sets an English fallback title for SSR; keep document.title in the active UI language by
// syncing it from the rendered page heading (or the localized "Home" label on `/`).
const useSyncDocumentTitle = (path: string, homeTitle: string) => {
  useEffect(() => {
    const apply = () => {
      if (path === '/') {
        document.title = `${homeTitle} | xrpeco`;
        return;
      }

      const heading = document.querySelector('#main h1')?.textContent?.trim();
      if (heading) {
        document.title = `${heading} | xrpeco`;
      }
    };

    apply();
    const main = document.getElementById('main');
    if (!main) {
      return;
    }

    const observer = new MutationObserver(apply);
    observer.observe(main, { characterData: true, childList: true, subtree: true });

    return () => observer.disconnect();
  }, [path, homeTitle]);
};

export default function Layout({ children }: { children: ReactNode }) {
  return (
    <LocaleContext>
      <Shell>{children}</Shell>
    </LocaleContext>
  );
}

// Its own component, under LocaleContext: the context remounts its children on a language change, and only strings
// computed inside them follow. Computed in Layout, the skip link and these labels stayed in the first language.
const Shell = ({ children }: { children: ReactNode }) => {
  const router = useRouter();
  const shared = useShared<SharedData>();
  const userId = shared.auth.user?.id;
  const origin = typeof window === 'undefined' ? shared.origin : window.location.origin;
  useFocusPageHeading(router.path);
  useSyncDocumentTitle(router.path, fbs('Home', 'Page title: home'));
  // The page the document loaded with paints at once: `@starting-style` also matches an element's first style, so the
  // fade would hold the server-rendered first paint (and its LCP) at opacity 0. Pages reached in the app fade in.
  const [loadedPath] = useState(router.path);
  return (
    <EcoFateClient origin={origin} userId={userId}>
      <OutboxFlush />
      <NavProgress />
      <ConfirmHost />
      <UpdatePrompt />
      {/* daisyUI opts selects into Chrome's customizable `appearance: base-select`, whose selected text ignores the
            select's width (no ellipsis; it ran under the arrow and widened /relief at 360px). The native control keeps both. */}
      <div className="drawer bg-base-200 [&_.select]:appearance-none">
        {/* daisyUI's state; the header's menu button operates it, so it stays out of the a11y tree and tab order. */}
        <input
          aria-hidden
          aria-label={fbs('Main menu', 'Dock: landmark label')}
          className="drawer-toggle"
          id={drawerId}
          tabIndex={-1}
          type="checkbox"
        />
        <div className="drawer-content flex min-h-screen flex-col pb-[calc(4rem+env(safe-area-inset-bottom))] font-sans text-base-content antialiased lg:pb-0">
          <a
            className="sr-only z-100 rounded-field bg-primary px-4 py-2 text-primary-content focus:not-sr-only focus:fixed focus:top-3 focus:left-3"
            href="#main"
            onClick={(event) => {
              const main = document.getElementById('main');

              // Lands on the page's <h1>; without JavaScript yet, the anchor still reaches <main>.
              if (main) {
                event.preventDefault();
                focusPageStart(main);
              }
            }}
          >
            <fbt desc="Accessibility: skip to main content">Skip to content</fbt>
          </a>
          <div className="contents print:hidden">
            <Header />
          </div>
          {/* At least a screen tall, so the footer always starts below the fold: swapping the loading screen for a
              short page (a 404, an empty wallet) or a page growing as its data arrives moves nothing in view. */}
          <main className="min-h-dvh flex-1" id="main">
            <ErrorBoundary
              fallbackRender={({ error }) => (
                <Section center className="min-h-[60vh]">
                  <ErrorView error={error} />
                </Section>
              )}
              resetKeys={[router.path]}
            >
              <Suspense fallback={<Thinking />}>
                <NuqsAdapter>
                  {/* Keyed by path, so every page mounts afresh and fades in (not with reduced motion). */}
                  <div
                    className={cx(
                      router.path !== loadedPath &&
                        'motion-safe:transition-opacity motion-safe:duration-200 motion-safe:starting:opacity-0',
                    )}
                    key={router.path}
                  >
                    {children}
                  </div>
                  <AgentFab />
                </NuqsAdapter>
              </Suspense>
            </ErrorBoundary>
          </main>
          <div className="contents print:hidden">
            <Footer />
            <Dock />
          </div>
        </div>
        <div className="drawer-side z-60 2xl:hidden" id={drawerPanelId}>
          <label
            aria-label={fbs('Close menu', 'Drawer: closes the navigation drawer')}
            className="drawer-overlay backdrop-blur-sm"
            htmlFor={drawerId}
          />
          <AppMenu />
        </div>
      </div>
    </EcoFateClient>
  );
};
