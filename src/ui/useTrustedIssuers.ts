import { fetch as fetchRoute } from 'void/client';
import type { TrustedIssuers } from '../xrpl/issuers.ts';
import useLedger from '../xrpl/useLedger.ts';

const NONE: TrustedIssuers = { register: null, relief: null, verifier: null };

/** The issuers this deployment names credentials for; none until loaded, so nothing is named on trust. */
export default function useTrustedIssuers(): TrustedIssuers {
  const read = useLedger(() => fetchRoute('/api/issuers'), 'trusted-issuers');

  return read.status === 'ready' ? read.data : NONE;
}
