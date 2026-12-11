import { createLocaleContext } from 'fbtee';
import ja from '../translations/ja-JP.json';
import AvailableLanguages from './AvailableLanguages.tsx';

// Plain TypeScript on purpose: modules that word their output with `fbs` (the relief data, board moderation) import
// this to set fbtee up, and the seed script that imports them cannot parse JSX.
// Japanese is the default and ships in the bundle, so the server HTML and the first client render are both
// Japanese. Other languages load on demand once the user picks one.
export const Context = createLocaleContext({
  availableLanguages: AvailableLanguages,
  clientLocales: ['ja-JP'],
  fallbackLocale: 'ja-JP',
  loadLocale: async (locale) => {
    if (locale !== 'en-US' && AvailableLanguages.has(locale)) {
      return (await import(`../translations/${locale}.json`)).default[locale];
    }

    return {};
  },
  translations: ja,
});
