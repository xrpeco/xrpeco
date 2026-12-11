import { createParser, useQueryState } from 'nuqs';
import { useEffect } from 'react';
import * as v from 'valibot';
import { asPrefecture, type Prefecture } from './prefectures.ts';
import { notifyStored, storedAtom, useStored } from './storage.ts';

// localStorage: the user's choice, '' meaning "all of Japan". sessionStorage: Cloudflare's IP guess for this tab.
const SAVED_KEY = 'eco:prefecture';
const GUESS_KEY = 'eco:geo-prefecture';

const stored = v.nullable(
  v.pipe(
    v.string(),
    v.transform((value: string) => asPrefecture(value)),
  ),
);

const savedAtom = storedAtom<Prefecture | '' | null>(SAVED_KEY, stored, null);
const guessAtom = storedAtom<Prefecture | '' | null>(GUESS_KEY, stored, null, 'sessionStorage');

/** `?pref=`: unknown names read as absent. Each choice is a history entry, so Back restores the previous filter. */
export const prefParser = createParser({
  parse: (value) => asPrefecture(value) || null,
  serialize: (value: Prefecture) => value,
}).withOptions({ history: 'push' });

const geoAnswer = v.object({ prefecture: v.nullable(v.string()) });
let guessing = false;

// One /api/geo call per tab, and only on pages that have no prefecture in the URL or a saved choice.
const readKey = (area: 'localStorage' | 'sessionStorage', key: string) => {
  try {
    return globalThis[area].getItem(key);
  } catch {
    return null;
  }
};

const writeKey = (area: 'localStorage' | 'sessionStorage', key: string, value: string) => {
  try {
    globalThis[area].setItem(key, value);
  } catch {
    // Without storage the choice is not remembered after a reload.
  }
};

const guess = () => {
  if (
    guessing ||
    readKey('localStorage', SAVED_KEY) !== null ||
    readKey('sessionStorage', GUESS_KEY) !== null
  ) {
    return;
  }

  guessing = true;
  void fetch('/api/geo', { signal: AbortSignal.timeout(8000) })
    .then(async (response) => {
      if (!response.ok) {
        throw new Error(`/api/geo answered ${response.status}`);
      }

      return v.parse(geoAnswer, await response.json());
    })
    .then(
      ({ prefecture }) => asPrefecture(prefecture),
      // ponytail: a failed guess counts as "no prefecture" for the rest of this tab, so pages waiting on it go on;
      // a new tab asks again.
      () => '',
    )
    .then((prefecture) => {
      writeKey('sessionStorage', GUESS_KEY, JSON.stringify(prefecture));
      notifyStored(GUESS_KEY);
    });
};

export const savePrefecture = (prefecture: Prefecture | '') => {
  writeKey('localStorage', SAVED_KEY, JSON.stringify(prefecture));
  notifyStored(SAVED_KEY);
};

/** The prefecture this device chose, '' for all of Japan, null before any choice. Never a guess. */
export const useSavedPrefecture = () => useStored(savedAtom);

// Precedence: URL `?pref=` > saved choice > Cloudflare's guess > ''. A choice goes to both the URL and storage.
export default function usePrefecture() {
  const [urlPref, setUrlPref] = useQueryState('pref', prefParser);
  const saved = useStored(savedAtom);
  const guessed = useStored(guessAtom);

  // `guess` asks once per tab and stores the answer, which every `useStored(guessAtom)` reads: no per-render fetch.
  // react-doctor-disable-next-line react-doctor/no-fetch-in-effect
  useEffect(() => {
    if (!urlPref) {
      guess();
    }
  }, [urlPref]);

  return {
    prefecture: urlPref ?? saved ?? guessed ?? '',
    /** False only while the first-visit guess is out: the prefecture above may still change by itself. */
    settled: urlPref !== null || saved !== null || guessed !== null,
    save: (prefecture: Prefecture | '') => {
      savePrefecture(prefecture);
      void setUrlPref(prefecture || null);
    },
  };
}
