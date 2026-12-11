import { useRouter } from '@void/react';
import type { ReactNode } from 'react';
import { buttonClasses } from './Button.tsx';
import Card from './Card.tsx';
import { OfflineLink } from './nav.tsx';

export default function WalletRequired({ children }: { children: ReactNode }) {
  const { path, url } = useRouter();

  return (
    <Card>
      <p>{children}</p>
      {/* /wallet sends them back here once the backup is written down (pages/wallet.tsx). */}
      <OfflineLink
        className={buttonClasses({ className: 'w-fit' })}
        href={`/wallet?next=${encodeURIComponent(`${path}${url.search}`)}`}
      >
        <fbt desc="Wallet required: link to create a wallet">Create a wallet</fbt>
      </OfflineLink>
    </Card>
  );
}
