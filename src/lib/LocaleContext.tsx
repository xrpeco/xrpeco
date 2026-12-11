/// <reference types="fbtee/ReactTypes.d.ts" />

import { useLocaleContext } from 'fbtee';
import { ReactNode, startTransition, useEffect, useState } from 'react';
import AvailableLanguages from './AvailableLanguages.tsx';
import { Context } from './localeSetup.ts';

function RestoreLocale({ onRestore, restored }: { onRestore: () => void; restored: boolean }) {
  const { locale, setLocale } = useLocaleContext();
  useEffect(() => {
    if (restored) {
      return;
    }

    onRestore();
    let savedLocale: string | null = null;

    try {
      savedLocale = localStorage.getItem('fbtee:locale');
    } catch {
      // Without storage the choice is not remembered; fall through to the browser language.
    }

    // An explicit choice wins; otherwise the browser language, so a visitor who reads no Japanese is not stuck on
    // the Japanese default in an emergency. The server still renders Japanese, so they see one switch.
    const preferred = savedLocale ? [savedLocale.replaceAll('_', '-')] : [...navigator.languages];

    const nextLocale = preferred
      .map((value) =>
        AvailableLanguages.has(value)
          ? value
          : [...AvailableLanguages.keys()].find(
              (available) => available.split('-')[0] === value.split('-')[0],
            ),
      )
      .find(Boolean);

    if (nextLocale && nextLocale !== locale) {
      startTransition(() => setLocale(nextLocale));
    }
  }, [locale, setLocale, restored, onRestore]);
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  return null;
}

/** Persists the preference and switches locale in a transition, so callers never need `startTransition`. */
export function useChangeLocale() {
  const { locale, localeChangeIsPending, setLocale } = useLocaleContext();

  return {
    changeLocale: (nextLocale: string) => {
      try {
        localStorage.setItem('fbtee:locale', nextLocale);
      } catch {
        // Changing the language still works without browser storage.
      }

      startTransition(() => setLocale(nextLocale));
    },
    locale,
    localeChangeIsPending,
  };
}

export default function LocaleContext({ children }: { children: ReactNode }) {
  const [restored, setRestored] = useState(false);

  return (
    <Context>
      <RestoreLocale onRestore={() => setRestored(true)} restored={restored} />
      {children}
    </Context>
  );
}
