import type { ReactNode } from 'react';
import cx from '../lib/cx.tsx';

const gaps = { 16: 'gap-4', 24: 'gap-6' } as const;

export default function Section({
  center,
  children,
  className,
  gap = 24,
  lead,
  title,
}: {
  center?: boolean;
  children: ReactNode;
  className?: string;
  gap?: keyof typeof gaps;
  lead?: ReactNode;
  title?: ReactNode;
}) {
  return (
    <section
      className={cx(
        'mx-auto flex w-full max-w-7xl flex-col px-4 py-8 sm:px-6 lg:px-8 lg:py-12',
        center ? 'justify-center' : 'justify-start',
        gaps[gap],
        className,
      )}
    >
      {title ? (
        <header className="flex flex-col gap-2">
          <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
          {lead ? <p className="max-w-prose text-base-content/70">{lead}</p> : null}
        </header>
      ) : null}
      {children}
    </section>
  );
}
