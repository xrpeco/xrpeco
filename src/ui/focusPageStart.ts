/**
 * Focuses the page's <h1>, or <main> while the page has none yet (still loading). <main> loses its `tabindex` again on
 * blur: left focusable, a click on any text in it would move the Tab start point back to its top.
 */
export default function focusPageStart(main: HTMLElement, options?: FocusOptions) {
  const heading = main.querySelector('h1');

  if (heading) {
    heading.tabIndex = -1;
    heading.focus(options);

    return;
  }

  main.tabIndex = -1;
  main.addEventListener('blur', () => main.removeAttribute('tabindex'), { once: true });
  main.focus(options);
}

/**
 * After a client navigation (not the first render), focuses the new page's start, unless the URL names an anchor (the
 * browser's own scroll and focus) or the new page already focused something inside <main> (a search box).
 */
export const focusAfterNavigation = (
  main: HTMLElement | null,
  { hash, navigated }: { hash: string; navigated: boolean },
) => {
  const active = document.activeElement;

  if (!navigated || !main || hash || (active && active !== main && main.contains(active))) {
    return;
  }

  focusPageStart(main, { preventScroll: true });
};
