import { useLocaleContext } from 'fbtee';
import { placeName, type Place } from '../geo/place.ts';
import cx from '../lib/cx.tsx';
import { asPrefecture, PREFECTURES, prefectureName, type Prefecture } from '../lib/prefectures.ts';
import { NO_ZOOM } from './Input.tsx';

/** A stored (Japanese) prefecture name in the reader's language. */
export const PrefectureName = ({ name }: { name: string }) => {
  const { locale } = useLocaleContext();

  return prefectureName(name, locale);
};

/** A town (prefecture + municipality) in the reader's language; the municipality stays as GSI names it. */
export const PlaceName = ({ place }: { place: Place }) => {
  const { locale } = useLocaleContext();

  return placeName(place, locale);
};

/** Stored prefecture names as one line in the reader's language. */
export const PrefectureList = ({ names }: { names: ReadonlyArray<string> }) => {
  const { locale } = useLocaleContext();

  return names
    .map((name) => prefectureName(name, locale))
    .join(locale.startsWith('ja') ? '、' : ', ');
};

export default function PrefectureSelect({
  className = 'select w-full bg-base-100',
  disabled,
  empty,
  label,
  onChange,
  value,
}: {
  className?: string;
  disabled?: boolean;
  /** Text of the '' option, e.g. "All prefectures". */
  empty: string;
  label: string;
  onChange: (value: Prefecture | '') => void;
  value: Prefecture | '';
}) {
  const { locale } = useLocaleContext();

  return (
    <select
      aria-label={label}
      className={cx(className, NO_ZOOM)}
      disabled={disabled}
      onChange={(event) => onChange(asPrefecture(event.target.value))}
      value={value}
    >
      <option value="">{empty}</option>
      {PREFECTURES.map((name) => (
        <option key={name} value={name}>
          {prefectureName(name, locale)}
        </option>
      ))}
    </select>
  );
}
