import { fbs } from 'fbtee';
import { navGroups, OfflineLink } from './nav.tsx';

const safetyItems = navGroups.find((group) => group.href === '/anpi')?.items ?? [];

/** Ties the safety pillar's pages together; each keeps its own route. */
export default function SafetyNav() {
  return (
    <nav
      aria-label={fbs('Safety pages', 'Safety sub-navigation: landmark label')}
      className="tabs-box tabs w-full flex-wrap gap-1"
    >
      {safetyItems.map(({ href, label }) => (
        <OfflineLink
          activeMatch="prefix"
          className="tab min-w-fit flex-1 px-2.5 whitespace-nowrap"
          href={href}
          key={href}
        >
          {label()}
        </OfflineLink>
      ))}
    </nav>
  );
}
