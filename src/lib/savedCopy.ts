import { useLocaleContext } from 'fbtee';
import { useEffect, useState } from 'react';
import useOnline from './useOnline.ts';

const UNITS = [
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
] as const;

/** "3 hr. ago", "yesterday" in the reader's language; under a minute reads as "this minute". */
export const ageLabel = (savedAt: number, now: number, locale: string) => {
  const formatter = new Intl.RelativeTimeFormat(locale, { numeric: 'auto', style: 'short' });
  const diff = savedAt - now;
  const unit = UNITS.find(([, ms]) => Math.abs(diff) >= ms);

  return unit
    ? formatter.format(Math.round(diff / unit[1]), unit[0])
    : formatter.format(0, 'minute');
};

/**
 * When the Service Worker fetched the copy of this page it is showing: the `Date` the server stamped on the saved
 * response (the page itself cannot read the headers of its own navigation). Null without a saved copy.
 */
export const readSavedAt = async (): Promise<number | null> => {
  if (typeof caches === 'undefined') {
    return null;
  }

  // The tool pages are saved under their path, every other page under its whole URL.
  const saved = (await caches.match(location.pathname)) ?? (await caches.match(location.href));
  const at = Date.parse(saved?.headers.get('date') ?? '');

  return Number.isNaN(at) ? null : at;
};

/** Offline only: how long ago the copy of this page on screen was fetched; null online or when unknown. */
export default function useSavedAge() {
  const online = useOnline();
  const { locale } = useLocaleContext();
  const [age, setAge] = useState<string | null>(null);

  useEffect(() => {
    if (online) {
      return;
    }

    let current = true;

    void readSavedAt().then((at) => {
      if (current) {
        setAge(at === null ? null : ageLabel(at, Date.now(), locale));
      }
    });

    return () => {
      current = false;
    };
  }, [online, locale]);

  return online ? null : age;
}
