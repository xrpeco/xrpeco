import { useRouter } from '@void/react';
import {
  renderQueryString,
  unstable_createAdapterProvider as createAdapterProvider,
  type unstable_UpdateUrlFunction as UpdateUrlFunction,
} from 'nuqs/adapters/custom';
import { useSyncExternalStore } from 'react';

// nuqs ships no Void adapter. Shallow updates go straight to the History API; `shallow: false` becomes a Void visit,
// so loaders see the new query. Void's own navigations re-render every `useRouter` reader with the new URL.
const UPDATE_EVENT = 'eco:query';

const subscribe = (onChange: () => void) => {
  window.addEventListener(UPDATE_EVENT, onChange);
  window.addEventListener('popstate', onChange);

  return () => {
    window.removeEventListener(UPDATE_EVENT, onChange);
    window.removeEventListener('popstate', onChange);
  };
};

let cached = { key: '', search: new URLSearchParams() };

const parse = (search: string) => {
  if (cached.key !== search) {
    cached = { key: search, search: new URLSearchParams(search) };
  }

  return cached.search;
};

export const NuqsAdapter = createAdapterProvider(() => {
  const router = useRouter();

  // The server snapshot is the request URL, so SSR and hydration render the same filtered page as the page loads.
  const searchParams = useSyncExternalStore(
    subscribe,
    () => parse(location.search),
    () => parse(router.url.search),
  );

  const updateUrl: UpdateUrlFunction = (search, { history: mode, scroll, shallow }) => {
    const url = new URL(location.href);
    url.search = renderQueryString(search);

    if (!shallow) {
      return router
        .visit(url, {
          preserveScroll: !scroll,
          preserveState: true,
          replace: mode === 'replace',
        })
        .then(() => {});
    }

    // Keep Void's history state so its popstate handler still knows the entry.
    (mode === 'push' ? history.pushState : history.replaceState).call(
      history,
      history.state,
      '',
      url,
    );
    window.dispatchEvent(new Event(UPDATE_EVENT));

    if (scroll) {
      window.scrollTo({ top: 0 });
    }
  };

  return { searchParams, updateUrl };
});
