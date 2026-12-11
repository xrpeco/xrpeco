import { fbs } from 'fbtee';
import { CircleCheck, X } from 'lucide-react';
import type { ReactNode } from 'react';

// For async results: a toast does not push the form around the way an inline alert does.
// `mb-20` keeps it above the mobile dock.
export default function Toast({ children, onClose }: { children: ReactNode; onClose: () => void }) {
  return (
    <div aria-live="polite" className="toast toast-center z-40 mb-20 sm:toast-end sm:mb-0">
      <div className="alert max-w-[calc(100vw-2rem)] alert-success shadow-lg" role="status">
        <CircleCheck aria-hidden className="size-5 shrink-0" />
        <span className="whitespace-normal">{children}</span>
        <button
          aria-label={fbs('Close', 'Toast: close button')}
          className="btn btn-circle btn-ghost btn-xs"
          onClick={onClose}
          type="button"
        >
          <X aria-hidden className="size-4" />
        </button>
      </div>
    </div>
  );
}
