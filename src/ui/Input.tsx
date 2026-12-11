import type { InputHTMLAttributes, Ref, TextareaHTMLAttributes } from 'react';
import cx from '../lib/cx.tsx';

// iOS Safari zooms into a field under 16px on focus and leaves the page panned sideways.
export const NO_ZOOM = 'text-base sm:text-sm';

// The explicit `aria-label` looks redundant next to `...props`, but daisyUI Blueprint's static check only sees a
// label on these wrappers when it is named; removing it brings its warnings back.
export default function Input({
  'aria-label': ariaLabel,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      aria-label={ariaLabel}
      className={cx('input w-full bg-base-100', NO_ZOOM, className)}
      {...props}
    />
  );
}

export function TextArea({
  'aria-label': ariaLabel,
  className,
  ...props
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return (
    <textarea
      aria-label={ariaLabel}
      className={cx(
        'textarea min-h-28 w-full resize-none bg-base-100 leading-relaxed',
        NO_ZOOM,
        className,
      )}
      {...props}
    />
  );
}

export function CheckBox({
  'aria-label': ariaLabel,
  className,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return (
    <input
      aria-label={ariaLabel}
      className={cx('checkbox checkbox-sm', className)}
      type="checkbox"
      {...props}
    />
  );
}
