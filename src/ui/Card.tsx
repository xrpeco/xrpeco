import type { ReactNode } from 'react';
import cx from '../lib/cx.tsx';

// `stretch` (default) lets cards in a grid row share one height; `stretch={false}` keeps a short card at its content
// height next to a tall one. `min-w-0` lets wide content (tables) scroll inside the card instead of stretching the grid.
export default function Card({
  children,
  id,
  stretch = true,
  title,
}: {
  children: ReactNode;
  id?: string;
  stretch?: boolean;
  title?: ReactNode;
}) {
  return (
    <div
      className={cx(
        'card min-w-0 scroll-mt-20 border-base-300 bg-base-100 shadow-sm card-border',
        stretch ? 'h-full' : 'self-start',
      )}
      id={id}
    >
      <div className="card-body min-w-0 gap-4">
        {title ? <h2 className="card-title text-xl">{title}</h2> : null}
        {children}
      </div>
    </div>
  );
}
