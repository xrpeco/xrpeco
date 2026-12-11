const ARMED_MS = 30_000;

type Armed = { at: number; element: HTMLElement };

let armed: Armed | null = null;
let installed = false;

const disarm = () => {
  armed?.element.classList.remove('print-target');
  armed = null;
};

const install = () => {
  if (installed) {
    return;
  }

  installed = true;

  window.addEventListener('beforeprint', () => {
    if (armed && Date.now() - armed.at <= ARMED_MS) {
      armed.element.classList.add('print-target');

      return;
    }

    // Nothing was asked for, or the request is far too old to be this dialog.
    disarm();
  });

  window.addEventListener('afterprint', disarm);
};

/**
 * Prints one element as the whole page (a paper voucher). Everything in `<main>` is hidden by the `@media print`
 * rule in `src/App.css` while the target carries `print-target`, and the target is lifted to the page origin.
 *
 * The class goes on in `beforeprint`, because a browser may open its dialog after `print()` has returned, and comes
 * off in `afterprint`. The target is armed only briefly: a blocked `print()` (some webviews, a denied dialog) fires
 * neither event, and a much later Ctrl+P must print the page as usual rather than a stale card.
 */
export const printOnly = (element: HTMLElement) => {
  install();
  // A second click, or one after a dialog that never reported: start from a clean page.
  disarm();
  armed = { at: Date.now(), element };
  window.print();
};
