import { Link, useRouter, useShared } from '@void/react';
import { fbs } from 'fbtee';
import {
  Bot,
  ChevronDown,
  Clock,
  Home,
  LogIn,
  LogOut,
  Menu,
  Palette,
  UserRound,
  WifiOff,
} from 'lucide-react';
import { useEffect, useLayoutEffect, useRef } from 'react';
import cx from '../lib/cx.tsx';
import useSavedAge from '../lib/savedCopy.ts';
import type { SharedData } from '../lib/shared.ts';
import { closeDropdown, drawerPanelId, setDrawer, useDrawerOpen } from '../lib/theme.ts';
import useOnline from '../lib/useOnline.ts';
import useWaiting, { waitingHref } from '../lib/useWaiting.ts';
import { useSignOutChoice } from '../user/SignOutDialog.tsx';
import { buttonClasses } from './Button.tsx';
import EcoMark from './EcoMark.tsx';
import LocaleSwitcher from './LocaleSwitcher.tsx';
import { groupActive, isActive, navGroups, OfflineLink } from './nav.tsx';
import ThemeOptions from './ThemeOptions.tsx';

// The popover id doubles as the CSS anchor name that places each menu under its button.
const themeMenuId = 'theme-menu';
const accountMenuId = 'account-menu';

const navClass = (active: boolean) =>
  cx(
    'inline-flex items-center gap-1.5 rounded-field px-2.5 py-1.5 text-sm font-medium whitespace-nowrap transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary',
    active
      ? 'bg-base-200 text-base-content'
      : 'text-base-content/70 hover:bg-base-200/70 hover:text-base-content',
  );

const initialOf = (name: string | null | undefined) =>
  (name?.trim().charAt(0) || '?').toUpperCase();

const Logo = () => (
  <Link
    aria-label="xrpeco"
    className="group flex min-h-11 shrink-0 items-center gap-2.5 rounded-field focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-primary"
    href="/"
  >
    <span className="flex size-9 items-center justify-center text-secondary transition duration-300 group-hover:-rotate-6">
      <EcoMark className="size-9" />
    </span>
    <span className="flex flex-col">
      <span className="font-display text-xl leading-none font-semibold tracking-tight sm:text-2xl">
        xrpeco
      </span>
      <span className="hidden text-xs leading-tight whitespace-nowrap text-base-content/70 group-data-[extras=full]/header:block md:max-lg:group-data-[extras=unmeasured]/header:block">
        <fbt desc="xrpeco tagline">Safe to give. Open to verify. Direct to reach.</fbt>
      </span>
    </span>
  </Link>
);

const OfflineBadge = () => {
  const online = useOnline();
  const age = useSavedAge();

  return online ? (
    <span
      className="badge gap-1.5 badge-soft badge-sm badge-success max-sm:px-1.5"
      title={fbs('Online (live connection)', 'Header: tooltip of the online badge')}
    >
      <span aria-hidden className="status animate-pulse status-success status-sm" />
      <span className="max-sm:sr-only">
        <fbt desc="Header: online badge">Online</fbt>
      </span>
    </span>
  ) : (
    <span
      className="badge gap-1 badge-soft badge-sm whitespace-nowrap badge-warning"
      title={fbs(
        'Offline (saved on this device, works without signal)',
        'Header: tooltip of the offline badge',
      )}
    >
      <WifiOff aria-hidden className="size-3" />
      <fbt desc="Header: offline badge">Offline</fbt>
      {age === null ? null : (
        <span className="font-normal">
          <fbt desc="Header: when the saved copy of this page on screen was fetched; the param is a phrase like '3 hr. ago'">
            · saved <fbt:param name="age">{age}</fbt:param>
          </fbt>
        </span>
      )}
    </span>
  );
};

const WaitingBadge = () => {
  const waiting = useWaiting();
  const count = waiting.anpi + waiting.payments + waiting.posts + waiting.proxy;

  return count === 0 ? null : (
    <OfflineLink
      aria-label={fbs(
        [fbs.param('count', count), ' waiting to send'],
        'Header: badge counting signed payments and safety reports not sent yet; links to where they are listed',
      )}
      className="badge gap-1 badge-soft badge-sm badge-info"
      href={waitingHref(waiting)}
    >
      <Clock aria-hidden className="size-3" />
      {count}
      <span className="hidden sm:inline">
        <fbt desc="Header: suffix after the number of items not sent yet">waiting</fbt>
      </span>
    </OfflineLink>
  );
};

// Opens the navigation drawer. Opening moves focus into the menu (it comes after the page in the DOM); Escape
// closes it and brings focus back here.
const MenuButton = () => {
  const open = useDrawerOpen();
  const button = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) {
      return;
    }

    // daisyUI fades the panel in after a short delay, and a still-hidden link refuses focus.
    const panel = document.getElementById(drawerPanelId);
    const focusFirst = () => panel?.querySelector<HTMLElement>('a[href], button')?.focus();

    if (panel && getComputedStyle(panel).visibility !== 'visible') {
      panel.addEventListener('transitionend', focusFirst, { once: true });
    } else {
      focusFirst();
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawer(false);
        button.current?.focus();
      }
    };

    window.addEventListener('keydown', onKeyDown);

    return () => {
      panel?.removeEventListener('transitionend', focusFirst);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <button
      aria-controls={drawerPanelId}
      aria-expanded={open}
      className="btn btn-square btn-ghost btn-sm max-sm:btn-md lg:group-data-[extras=full]/header:hidden lg:group-data-[extras=shown]/header:hidden lg:group-data-[extras=unmeasured]/header:hidden"
      onClick={() => setDrawer(!open)}
      ref={button}
      type="button"
    >
      <Menu aria-hidden className="h-5 w-5" />
      <span className="sr-only">{fbs('Open menu', 'Header: opens the navigation drawer')}</span>
    </button>
  );
};

/**
 * Language and theme sit in the header whenever the whole row fits with them, at any width and in any language, and
 * otherwise only in the drawer; the tagline comes last, only when it fits as well. No breakpoint can say when that is:
 * the labels change length with the language. The row is measured state by state, richest first; the attribute
 * settles before paint, so nothing flickers. The server HTML (shown until hydration) cannot measure, so it guesses
 * what the measurement finds in Japanese and English: the extras from `sm` up, and the tagline too from `md` to `lg`.
 */
const useHeaderExtras = () => {
  const header = useRef<HTMLElement>(null);
  const row = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const host = header.current;
    const inner = row.current;

    if (!host || !inner) {
      return;
    }

    const measure = () => {
      for (const state of ['full', 'shown']) {
        host.dataset.extras = state;

        if (inner.scrollWidth <= inner.clientWidth) {
          return;
        }
      }

      host.dataset.extras = 'hidden';
    };

    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(inner);

    for (const child of inner.children) {
      observer.observe(child);
    }

    return () => observer.disconnect();
  }, []);

  return { header, row };
};

export default function Header() {
  const router = useRouter();
  const { header, row } = useHeaderExtras();
  const { dialog: signOutDialog, signOut } = useSignOutChoice();
  const { auth } = useShared<SharedData>();
  const pathname = router.path;
  const session = auth.user;

  return (
    <header
      className="group/header sticky top-0 z-50 border-b border-base-300/70 bg-base-100/85 pt-[env(safe-area-inset-top)] backdrop-blur-xl"
      data-extras="unmeasured"
      ref={header}
    >
      <div
        className="mx-auto flex h-16 w-full max-w-7xl items-center gap-2 pr-[max(1rem,env(safe-area-inset-right))] pl-[max(1rem,env(safe-area-inset-left))] sm:gap-3 sm:px-6 lg:px-8"
        ref={row}
      >
        <MenuButton />
        <Logo />
        <nav
          aria-label={fbs(
            'Primary navigation',
            'Header: landmark label of the main site navigation',
          )}
          className="ml-2 hidden shrink-0 items-center gap-0.5 lg:flex xl:ml-4"
        >
          <OfflineLink
            aria-current={pathname === '/' ? 'page' : undefined}
            className={cx(navClass(pathname === '/'), 'max-xl:hidden')}
            href="/"
          >
            <Home
              aria-hidden
              className={cx('size-4', pathname === '/' ? 'text-primary' : 'opacity-70')}
            />
            <fbt desc="Nav: home">Home</fbt>
          </OfflineLink>
          {navGroups.map((group) => {
            const active = groupActive(group, pathname);
            const menuId = `nav-menu-${group.href.replaceAll(/\W/g, '')}`;
            const Icon = group.icon;

            return (
              <div key={group.href}>
                <button
                  className={navClass(active)}
                  popoverTarget={menuId}
                  style={{ anchorName: `--${menuId}` }}
                  type="button"
                >
                  <Icon
                    aria-hidden
                    className={cx('size-4', active ? 'text-primary' : 'opacity-70')}
                  />
                  {group.label()}
                  <ChevronDown aria-hidden className="size-3.5 opacity-50" />
                </button>
                <ul
                  className="menu dropdown w-56 rounded-box border border-base-300 bg-base-100 p-2 shadow-xl"
                  id={menuId}
                  popover="auto"
                  style={{ positionAnchor: `--${menuId}` }}
                >
                  {group.items.map(({ href, icon: ItemIcon, label }) => (
                    <li key={href}>
                      <OfflineLink
                        aria-current={isActive(href, pathname) ? 'page' : undefined}
                        className={cx(isActive(href, pathname) && 'menu-active')}
                        href={href}
                        onClick={() => closeDropdown(menuId)}
                      >
                        <ItemIcon aria-hidden className="size-4" />
                        {label()}
                      </OfflineLink>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
          <Link
            aria-current={isActive('/agent', pathname) ? 'page' : undefined}
            className={cx(navClass(isActive('/agent', pathname)), 'max-xl:hidden')}
            href="/agent"
          >
            <Bot
              aria-hidden
              className={cx('size-4', isActive('/agent', pathname) ? 'text-primary' : 'opacity-70')}
            />
            <fbt desc="Nav: AI agent">Agent</fbt>
          </Link>
        </nav>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 whitespace-nowrap">
          <OfflineBadge />
          <WaitingBadge />
          {/* Shown when the row fits (useHeaderExtras); the drawer always has them too. */}
          <div className="hidden items-center gap-1.5 group-data-[extras=full]/header:flex group-data-[extras=shown]/header:flex sm:group-data-[extras=unmeasured]/header:flex">
            <LocaleSwitcher />
            <button
              aria-label={fbs('Theme', 'Header: theme menu label')}
              className={buttonClasses({ size: 'sm', variant: 'ghost' })}
              popoverTarget={themeMenuId}
              style={{ anchorName: `--${themeMenuId}` }}
              type="button"
            >
              <Palette aria-hidden className="size-4" />
              <ChevronDown aria-hidden className="size-3.5 opacity-50" />
            </button>
            <ul
              className="menu dropdown dropdown-end w-60 rounded-box border border-base-300 bg-base-100 p-2 shadow-xl"
              id={themeMenuId}
              popover="auto"
              style={{ positionAnchor: `--${themeMenuId}` }}
            >
              <li className="menu-title">
                <fbt desc="Theme menu button">Theme</fbt>
              </li>
              <ThemeOptions onChoose={() => closeDropdown(themeMenuId)} />
            </ul>
          </div>
          {session ? (
            <>
              <button
                aria-label={fbs('Account menu', 'Header: account menu label')}
                className="btn btn-circle btn-ghost btn-sm max-sm:btn-md"
                popoverTarget={accountMenuId}
                style={{ anchorName: `--${accountMenuId}` }}
                type="button"
              >
                <span className="avatar avatar-placeholder">
                  <span className="w-8 rounded-full bg-primary text-sm font-semibold text-primary-content">
                    {initialOf(session.name)}
                  </span>
                </span>
              </button>
              <ul
                className="menu dropdown dropdown-end w-64 rounded-box border border-base-300 bg-base-100 p-2 shadow-xl"
                id={accountMenuId}
                popover="auto"
                style={{ positionAnchor: `--${accountMenuId}` }}
              >
                <li className="menu-title">
                  <span className="text-sm break-all text-base-content normal-case">
                    {session.name}
                  </span>
                  <span className="text-xs font-normal break-all normal-case">{session.email}</span>
                </li>
                <li>
                  <Link href="/account" onClick={() => closeDropdown(accountMenuId)}>
                    <UserRound aria-hidden className="size-4" />
                    <fbt desc="Nav: account page">Account</fbt>
                  </Link>
                </li>
                <li>
                  <button
                    onClick={() => {
                      closeDropdown(accountMenuId);
                      signOut();
                    }}
                    type="button"
                  >
                    <LogOut aria-hidden className="h-4 w-4" />
                    <fbt desc="Logout button">Sign out</fbt>
                  </button>
                </li>
              </ul>
              {signOutDialog}
            </>
          ) : pathname !== '/login' ? (
            <Link
              aria-label={fbs('Sign in', 'Login button')}
              className={buttonClasses({
                className: 'gap-2 max-sm:btn-md',
                size: 'sm',
                variant: 'default',
              })}
              href="/login"
            >
              <LogIn aria-hidden className="h-4 w-4" />
              <span className="hidden sm:inline">
                <fbt desc="Login button">Sign in</fbt>
              </span>
            </Link>
          ) : null}
        </div>
      </div>
    </header>
  );
}
