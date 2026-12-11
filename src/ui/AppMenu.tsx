import { Link, useShared } from '@void/react';
import { Bot, Home, LogIn, LogOut, UserRound } from 'lucide-react';
import type { SharedData } from '../lib/shared.ts';
import { closeDrawer } from '../lib/theme.ts';
import { useSignOutChoice } from '../user/SignOutDialog.tsx';
import EcoMark from './EcoMark.tsx';
import LocaleSwitcher from './LocaleSwitcher.tsx';
import { navGroups, OfflineLink } from './nav.tsx';
import ThemeOptions from './ThemeOptions.tsx';

/** The navigation drawer: the same actions as the header, laid out for small screens. */
export default function AppMenu() {
  const { auth } = useShared<SharedData>();
  const { dialog: signOutDialog, signOut } = useSignOutChoice();
  const session = auth.user;

  return (
    <ul className="menu min-h-full w-80 max-w-[85vw] gap-1 bg-base-100 p-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(1rem,env(safe-area-inset-bottom))] text-base-content">
      <li className="mb-2">
        <div className="flex items-center gap-3 rounded-box border border-base-300/70 bg-base-200/60 p-3">
          <EcoMark className="size-10 shrink-0 text-secondary" />
          <div className="flex min-w-0 flex-col">
            <span className="truncate font-display text-xl leading-none font-semibold tracking-tight">
              xrpeco
            </span>
            {session ? (
              <span className="truncate text-xs text-base-content/70">{session.name}</span>
            ) : null}
          </div>
        </div>
      </li>
      <li>
        <OfflineLink href="/" onClick={closeDrawer}>
          <Home aria-hidden className="size-4" />
          <fbt desc="Nav: home">Home</fbt>
        </OfflineLink>
      </li>
      <li>
        <Link activeMatch="prefix" href="/agent" onClick={closeDrawer}>
          <Bot aria-hidden className="size-4" />
          <fbt desc="Nav: AI agent">Agent</fbt>
        </Link>
      </li>
      {navGroups.map((group) => (
        <li key={group.href}>
          <h2 className="flex items-center gap-2 menu-title">
            <group.icon aria-hidden className="size-4" />
            {group.label()}
          </h2>
          <ul>
            {group.items.map(({ href, icon: Icon, label }) => (
              <li key={href}>
                <OfflineLink
                  activeMatch={href.startsWith('/#') ? undefined : 'prefix'}
                  href={href}
                  onClick={closeDrawer}
                >
                  <Icon aria-hidden className="size-4" />
                  {label()}
                </OfflineLink>
              </li>
            ))}
          </ul>
        </li>
      ))}
      {session ? (
        <li>
          <Link activeMatch="prefix" href="/account" onClick={closeDrawer}>
            <UserRound aria-hidden className="size-4" />
            <fbt desc="Nav: account page">Account</fbt>
          </Link>
        </li>
      ) : null}
      <li>
        {session ? (
          <>
            <button
              onClick={() => {
                closeDrawer();
                signOut();
              }}
              type="button"
            >
              <LogOut aria-hidden className="size-4" />
              <fbt desc="Logout button">Sign out</fbt>
            </button>
            {signOutDialog}
          </>
        ) : (
          <Link href="/login" onClick={closeDrawer}>
            <LogIn aria-hidden className="size-4" />
            <fbt desc="Login button">Sign in</fbt>
          </Link>
        )}
      </li>
      <li className="mt-3 menu-title">
        <span className="font-mono text-xs tracking-widest uppercase">
          <fbt desc="Drawer: language section title">Language</fbt>
        </span>
      </li>
      <li>
        <LocaleSwitcher />
      </li>
      <li className="mt-3 menu-title">
        <span className="font-mono text-xs tracking-widest uppercase">
          <fbt desc="Theme menu button">Theme</fbt>
        </span>
      </li>
      <ThemeOptions onChoose={closeDrawer} />
    </ul>
  );
}
