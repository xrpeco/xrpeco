import { type ReactNode, useId } from 'react';
import { Button } from './Button.tsx';

// Rendered only while open, so the ref callback opens it once; Esc and the backdrop cancel.
export default function ConfirmDialog({
  children,
  confirm,
  danger = false,
  disabled = false,
  onCancel,
  onConfirm,
  title,
}: {
  children: ReactNode;
  confirm: ReactNode;
  danger?: boolean;
  disabled?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
  title: ReactNode;
}) {
  const titleId = useId();

  return (
    <dialog
      closedby="any"
      aria-labelledby={titleId}
      className="modal modal-bottom sm:modal-middle"
      onClose={onCancel}
      ref={(node) => {
        if (node && !node.open) {
          node.showModal();
        }
      }}
    >
      <div className="modal-box flex flex-col gap-3">
        <h3 className="text-lg font-bold" id={titleId}>
          {title}
        </h3>
        {children}
        <div className="modal-action">
          <form method="dialog">
            <Button type="submit" variant="ghost">
              <fbt desc="Confirm dialog: cancel button">Cancel</fbt>
            </Button>
          </form>
          <Button
            disabled={disabled}
            onClick={onConfirm}
            variant={danger ? 'destructive' : 'default'}
          >
            {confirm}
          </Button>
        </div>
      </div>
      <form className="modal-backdrop" method="dialog">
        <button type="submit">
          <fbt desc="Confirm dialog: close the dialog from the backdrop">Close</fbt>
        </button>
      </form>
    </dialog>
  );
}
