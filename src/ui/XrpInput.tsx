import cx from '../lib/cx.tsx';
import { parseXrp } from '../xrpl/network.ts';
import { NO_ZOOM } from './Input.tsx';

// daisyUI's `input` sits on the label so the unit renders inside the same field; the inner input stays bare.
export default function XrpInput({
  className,
  label,
  onChange,
  placeholder,
  unit = 'XRP',
  value,
}: {
  className?: string;
  label: string;
  onChange: (value: string) => void;
  placeholder?: string;
  unit?: string;
  value: string;
}) {
  return (
    <label className={cx('input bg-base-100', NO_ZOOM, className)}>
      <input
        aria-invalid={
          unit === 'XRP' && value.trim() !== '' && parseXrp(value) === null ? true : undefined
        }
        aria-label={label}
        autoComplete="off"
        className="min-w-0 grow tabular-nums"
        inputMode="decimal"
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        value={value}
      />
      <span className="label font-mono text-xs">{unit}</span>
    </label>
  );
}
