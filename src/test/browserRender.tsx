import type { ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach } from 'vite-plus/test';
import LocaleContext from '../lib/LocaleContext.tsx';

// Call once at module level: afterEach must be registered during collection, not inside a test.
// Tests set their own locale before the first render.
export const browserRender = () => {
  let root: Root | null = null;
  let host: HTMLDivElement | null = null;

  afterEach(() => {
    root?.unmount();
    root = null;

    host?.remove();
    host = null;
    localStorage.clear();
  });

  return (ui: ReactNode) => {
    if (!root) {
      host = document.body.appendChild(document.createElement('div'));
      root = createRoot(host);
    }

    root.render(<LocaleContext>{ui}</LocaleContext>);
  };
};
