import { useRouter } from '@void/react';
import { fbs } from 'fbtee';
import { dockItems, groupActive, OfflineLink } from './nav.tsx';

export default function Dock() {
  const { path } = useRouter();

  return (
    <nav
      aria-label={fbs('Main menu', 'Dock: landmark label')}
      className="dock dock-md border-t border-base-300 bg-base-100 pb-[env(safe-area-inset-bottom)] lg:hidden"
    >
      {dockItems.map((item) => {
        const { href, icon: Icon, label } = item;
        const active = groupActive(item, path);

        return (
          <OfflineLink
            aria-current={active ? 'page' : undefined}
            className={active ? 'dock-active' : undefined}
            href={href}
            key={href}
          >
            <Icon aria-hidden className="size-5" />
            <span className="dock-label">{label()}</span>
          </OfflineLink>
        );
      })}
    </nav>
  );
}
