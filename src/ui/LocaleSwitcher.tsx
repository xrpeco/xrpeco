import { Globe } from 'lucide-react';
import AvailableLanguages from '../lib/AvailableLanguages.tsx';
import cx from '../lib/cx.tsx';
import { useChangeLocale } from '../lib/LocaleContext.tsx';
import { NO_ZOOM } from './Input.tsx';

export default function LocaleSwitcher() {
  const { changeLocale, locale, localeChangeIsPending } = useChangeLocale();

  return (
    <label className="flex items-center gap-1.5 rounded-field px-2 py-1 text-base-content/70 transition-colors hover:bg-base-200/70 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-primary">
      <Globe aria-hidden className="size-4 shrink-0" strokeWidth={1.8} />
      <span className="sr-only">
        <fbt desc="Locale switcher button">Change language</fbt>
      </span>
      <select
        className={cx(
          'select w-36 max-w-40 field-sizing-content supports-[field-sizing:content]:w-auto border-0 select-ghost bg-transparent pl-0 font-medium select-sm focus:bg-transparent focus:outline-none',
          NO_ZOOM,
        )}
        disabled={localeChangeIsPending}
        onChange={(event) => changeLocale(event.target.value)}
        value={locale}
      >
        {[...AvailableLanguages].map(([value, name]) => (
          <option key={value} value={value}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
