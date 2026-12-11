import { Users } from 'lucide-react';
import Card from '../../ui/Card.tsx';
import Illustration from '../../ui/Illustration.tsx';
import { OfflineLink } from '../../ui/nav.tsx';

export default function AccessibleClaimsCard() {
  return (
    <Card>
      <h2 className="flex items-center gap-2 font-display text-base font-semibold">
        <Users aria-hidden className="size-5 text-secondary" />
        <fbt desc="Relief card heading: ways for older people and people with weak signal to receive aid">
          How older people and people with weak signal can receive aid
        </fbt>
      </h2>
      <div className="flex items-center gap-4">
        <ul className="grid min-w-0 flex-1 gap-2 text-sm sm:grid-cols-2">
          <li>
            <OfflineLink
              className="flex min-h-11 w-fit link items-center font-medium"
              href="/wallet"
            >
              <fbt desc="Relief accessible-claims list: passkey wallet">Passkey wallet</fbt>
            </OfflineLink>
            <fbt desc="Relief accessible-claims list: passkey explanation">
              Face ID or a fingerprint instead of a seed phrase.
            </fbt>
          </li>
          <li>
            <OfflineLink
              className="flex min-h-11 w-fit link items-center font-medium"
              href="/proxy"
            >
              <fbt desc="Relief accessible-claims list: proxy claims">Proxy claims</fbt>
            </OfflineLink>
            <fbt desc="Relief accessible-claims list: proxy explanation">
              Family or a volunteer claims and reports safety for someone without a phone.
            </fbt>
          </li>
          <li>
            <OfflineLink className="flex min-h-11 w-fit link items-center font-medium" href="/anpi">
              <fbt desc="Relief accessible-claims list: safety check">Safety check</fbt>
            </OfflineLink>
            <fbt desc="Relief accessible-claims list: safety check explanation">
              One tap to say “I am safe”, queued while offline.
            </fbt>
          </li>
          <li>
            <OfflineLink className="flex min-h-11 w-fit link items-center font-medium" href="/pay">
              <fbt desc="Relief accessible-claims list: offline payments">Offline payments</fbt>
            </OfflineLink>
            <fbt desc="Relief accessible-claims list: offline payments and languages explanation">
              Pre-signed Tickets pay without signal; every screen comes in Japanese, English,
              Chinese, Korean and Vietnamese.
            </fbt>
          </li>
        </ul>
        <Illustration name="proxy" />
        <Illustration className="hidden sm:block" name="relieved" />
      </div>
    </Card>
  );
}
