import { type ButtonHTMLAttributes, useOptimistic, useTransition } from 'react';
import { useFormStatus } from 'react-dom';
import cx from '../lib/cx.tsx';

type ButtonVariant = 'default' | 'destructive' | 'ghost' | 'outline' | 'secondary' | 'soft';

type ButtonSize = 'default' | 'sm' | 'xs';

const variantClasses: Record<ButtonVariant, string> = {
  default: 'btn-primary',
  destructive: 'btn-error',
  ghost: 'btn-ghost',
  outline: 'btn-outline',
  secondary: 'btn-secondary',
  soft: 'btn-primary btn-soft',
};

const sizeClasses: Record<ButtonSize, string> = {
  default: '',
  sm: 'btn-sm',
  xs: 'btn-xs',
};

/** daisyUI button classes. Use this on a link when it should look like a button. */
export const buttonClasses = ({
  className,
  size = 'default',
  variant = 'default',
}: {
  className?: string;
  size?: ButtonSize;
  variant?: ButtonVariant;
} = {}) =>
  cx('btn font-medium tracking-tight', variantClasses[variant], sizeClasses[size], className);

/** A long label (vi, ja) wraps inside a small button instead of pushing it past a 320 px card. */
export const WRAP_LABEL =
  'h-auto min-h-8 max-w-full py-1.5 text-left whitespace-normal max-sm:min-h-11';

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  size?: ButtonSize;
  variant?: ButtonVariant;
};

const Spinner = () => <span aria-hidden className="loading loading-xs loading-spinner" />;

const Button = ({
  action,
  children,
  className,
  disabled,
  onClick: initialOnClick,
  size,
  variant,
  ...props
}: ButtonProps & {
  action?: () => void;
}) => {
  const [isPending, startTransition] = useTransition();

  const onClick = initialOnClick || (action ? () => startTransition(action) : undefined);

  return (
    <button
      aria-busy={isPending || undefined}
      className={buttonClasses({ className, size, variant })}
      disabled={disabled !== undefined ? disabled : isPending}
      onClick={onClick}
      type="button"
      {...props}
    >
      {isPending ? <Spinner /> : null}
      {children}
    </button>
  );
};

const AsyncButton = ({
  action,
  children,
  className,
  disabled,
  size,
  variant,
  ...props
}: ButtonProps & {
  action?: () => Promise<void> | void;
}) => {
  const [optimisticIsPending, setOptimisticIsPending] = useOptimistic(false);
  const [transitionIsPending, startTransition] = useTransition();
  const { pending: formIsPending } = useFormStatus();

  const isPending = transitionIsPending || optimisticIsPending || formIsPending;

  const onClick = action
    ? () => {
        startTransition(async () => {
          setOptimisticIsPending(true);
          await action();
        });
      }
    : undefined;

  return (
    <button
      aria-busy={isPending || undefined}
      className={buttonClasses({ className, size, variant })}
      disabled={disabled || isPending || undefined}
      onClick={onClick}
      type="button"
      {...props}
    >
      {isPending ? <Spinner /> : null}
      {children}
    </button>
  );
};

export { AsyncButton, Button };
