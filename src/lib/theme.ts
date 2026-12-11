import { useEffect, useSyncExternalStore } from 'react';

export const themes = ['eco', 'eco-dark'] as const;

export type ThemeChoice = 'system' | (typeof themes)[number];

const listeners = new Set<() => void>();

const subscribe = (listener: () => void) => {
  listeners.add(listener);

  return () => {
    listeners.delete(listener);
  };
};

// The head script in void.config.ts sets `data-theme` before first paint; no attribute means "follow the OS".
const getTheme = (): ThemeChoice => {
  const value = document.documentElement.getAttribute('data-theme');

  return themes.find((theme) => theme === value) ?? 'system';
};

const getServerTheme = (): ThemeChoice => 'system';

// Same colors as `base-100` in src/App.css, the head script in void.config.ts, `public/offline.html`, and the manifest.
const themeColor = (theme: ThemeChoice) => {
  const dark =
    theme === 'system'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : theme === 'eco-dark';

  return dark ? '#0f141d' : '#fdfbf7';
};

const colorScheme = (theme: ThemeChoice) =>
  theme === 'system' ? 'light dark' : theme === 'eco-dark' ? 'dark' : 'light';

const applyThemeColor = (theme: ThemeChoice) => {
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', themeColor(theme));
  document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', colorScheme(theme));
};

const setTheme = (theme: ThemeChoice) => {
  const root = document.documentElement;

  try {
    if (theme === 'system') {
      root.removeAttribute('data-theme');
      localStorage.removeItem('eco:theme');
    } else {
      root.setAttribute('data-theme', theme);
      localStorage.setItem('eco:theme', theme);
    }
  } catch {
    // Storage can be unavailable; the theme still changes for this page view.
  }

  applyThemeColor(theme);

  for (const listener of listeners) {
    listener();
  }
};

export function useTheme() {
  const theme = useSyncExternalStore(subscribe, getTheme, getServerTheme);

  useEffect(() => {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const apply = () => applyThemeColor(getTheme());

    apply();
    media.addEventListener('change', apply);

    return () => media.removeEventListener('change', apply);
  }, [theme]);

  return { setTheme, theme };
}

export const closeDropdown = (id: string) => document.getElementById(id)?.hidePopover();

export const drawerId = 'app-drawer';
export const drawerPanelId = 'app-menu';

// daisyUI drives the drawer from this checkbox (`.drawer-toggle:checked ~ .drawer-side`), so it stays the source of
// truth; it is hidden from assistive tech and the header's button operates it instead.
const drawerToggle = () => document.querySelector<HTMLInputElement>(`#${drawerId}`);

// Setting `checked` fires no event on its own; the change event keeps `useDrawerOpen` in step.
export const setDrawer = (open: boolean) => {
  const toggle = drawerToggle();

  if (toggle && toggle.checked !== open) {
    toggle.checked = open;
    toggle.dispatchEvent(new Event('change', { bubbles: true }));
  }
};

export const closeDrawer = () => setDrawer(false);

const subscribeDrawer = (onChange: () => void) => {
  const toggle = drawerToggle();
  toggle?.addEventListener('change', onChange);

  return () => toggle?.removeEventListener('change', onChange);
};

export const useDrawerOpen = () =>
  useSyncExternalStore(
    subscribeDrawer,
    () => drawerToggle()?.checked ?? false,
    () => false,
  );
