import { Link, useShared } from '@void/react';
import { fbs } from 'fbtee';
import type { SharedData } from '../lib/shared.ts';
import { SOURCE_URL } from '../lib/source.ts';
import EcoMark from './EcoMark.tsx';
import { navGroups, OfflineLink } from './nav.tsx';

// 44 px tall: a footer link is a touch target too, and the lists sit packed close together.
const linkClass =
  'inline-flex min-h-11 items-center rounded-selector transition-colors hover:text-base-content focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';

export default function Footer() {
  const { auth, network } = useShared<SharedData>();

  return (
    <footer className="mt-auto border-t border-base-300/70 bg-base-100/50">
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-8 px-4 pt-10 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:px-6 lg:px-8">
        <div className="flex items-center gap-3">
          <EcoMark className="size-9 shrink-0 text-secondary" />
          <div className="flex flex-col">
            <span className="font-display text-lg leading-none font-semibold tracking-tight">
              xrpeco
            </span>
            <span className="text-xs text-base-content/70">
              <fbt desc="xrpeco tagline">Safe to give. Open to verify. Direct to reach.</fbt>
            </span>
          </div>
        </div>
        <p className="max-w-3xl text-xs leading-relaxed text-base-content/70">
          <fbt desc="Footer: why xrpeco sits under .eco, linking disaster relief to climate and sustainable recovery">
            As the climate warms, heavy rain and floods strike Japan more often. Helping hard-hit
            communities recover, and sending unused aid back to where it can help again instead of
            letting it sit idle, is our part in building a more resilient and sustainable society.
          </fbt>
        </p>
        <nav
          aria-label={fbs('Footer', 'Footer: landmark label')}
          className="grid grid-cols-2 gap-x-4 gap-y-6 text-sm sm:grid-cols-4"
        >
          {navGroups.map((group) => (
            <div className="flex flex-col gap-2" key={group.href}>
              <h2 className="font-mono text-xs tracking-widest text-base-content/70 uppercase">
                {group.label()}
              </h2>
              <ul className="flex flex-col text-base-content/70">
                {group.items.map(({ href, label }) => (
                  <li key={href}>
                    <OfflineLink className={linkClass} href={href}>
                      {label()}
                    </OfflineLink>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </nav>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-base-300/70 pt-4 text-sm text-base-content/70">
          <Link className={linkClass} href="/status">
            <fbt desc="Footer: link to the service status page">Status</fbt>
          </Link>
          <Link className={linkClass} href="/privacy">
            <fbt desc="Footer: link to the privacy page">Privacy</fbt>
          </Link>
          {auth.user ? null : (
            <Link className={linkClass} href="/login">
              <fbt desc="Login button">Sign in</fbt>
            </Link>
          )}
          <a className={linkClass} href={SOURCE_URL} rel="noreferrer" target="_blank">
            <fbt desc="Footer: link to the source code repository on GitHub">
              Source code (GitHub)
            </fbt>
          </a>
          <a
            className={linkClass}
            href="https://www.irasutoya.com/"
            rel="noreferrer"
            target="_blank"
          >
            <fbt desc="Footer: credit for the illustrations, linking to their author's site">
              Illustrations: Irasutoya
            </fbt>
          </a>
          <p className="font-mono text-xs tracking-widest uppercase sm:ml-auto">
            XRP Ledger · {network}
          </p>
        </div>
      </div>
    </footer>
  );
}
