import { CircleCheck, CircleMinus } from 'lucide-react';
import type { ReactNode } from 'react';
import { fetch as fetchRoute } from 'void/client';
import type { JsonValue } from 'xrp-dev/x402';
import { readIssuerTrust } from '../xrpl/issuers.ts';
import { useClient, useNetwork } from '../xrpl/network.ts';
import useLedger from '../xrpl/useLedger.ts';
import Card from './Card.tsx';
import CopyText from './CopyText.tsx';
import { LedgerError, LedgerLoading } from './LedgerState.tsx';

const fetchJson = async (url: string): Promise<JsonValue> => {
  const res = await fetch(url);

  return res.ok ? res.json() : null;
};

const Layer = ({ children, ok }: { children: ReactNode; ok: boolean }) => (
  <li className="flex items-start gap-2">
    {ok ? (
      <CircleCheck aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
    ) : (
      <CircleMinus aria-hidden className="mt-0.5 size-4 shrink-0 text-base-content/50" />
    )}
    <span>{children}</span>
  </li>
);

// Three separate answers (docs/tx/credentials.md): the issuer's own DID, its domain both ways, and whether this site
// accepts it. Only the last makes this site name its credentials; the first two are what anyone can check for themselves.
export default function IssuerTrust({ address }: { address: string }) {
  const client = useClient();
  const { networkId } = useNetwork();

  const trust = useLedger(
    async () =>
      readIssuerTrust({
        address,
        client,
        fetchJson,
        networkId,
        nowSec: Math.floor(Date.now() / 1000),
        trusted: await fetchRoute('/api/issuers'),
      }),
    address,
  );

  return (
    <Card
      title={
        <fbt desc="Issuer trust: card heading about who issues a credential">
          Who issues the eligibility credential
        </fbt>
      }
    >
      <CopyText text={address} />
      {trust.status === 'error' ? (
        <LedgerError error={trust.error} onRetry={trust.reload} />
      ) : trust.status === 'ready' ? (
        <ul className="flex flex-col gap-2 text-sm">
          <Layer ok={trust.data.did}>
            {trust.data.did ? (
              <fbt desc="Issuer trust: the issuer's DID on the ledger names a document with its signing key">
                Its DID on the ledger names a document with its credential signing key.
              </fbt>
            ) : (
              <fbt desc="Issuer trust: no usable DID document was found for the issuer">
                No DID document of its own was found.
              </fbt>
            )}
          </Layer>
          <Layer ok={trust.data.domain !== null}>
            {trust.data.domain ? (
              <fbt desc="Issuer trust: the issuer's domain and its DID name each other; the param is the domain">
                <fbt:param name="domain">{trust.data.domain}</fbt:param> and the DID name each
                other.
              </fbt>
            ) : (
              <fbt desc="Issuer trust: no domain links back to the issuer's DID">
                No domain links back to its DID.
              </fbt>
            )}
          </Layer>
          <Layer ok={trust.data.accepted}>
            {trust.data.accepted ? (
              <fbt desc="Issuer trust: this site accepts the issuer's credentials">
                This site accepts its credentials.
              </fbt>
            ) : (
              <fbt desc="Issuer trust: this site does not accept the issuer's credentials, whatever its DID and domain say">
                This site does not accept its credentials.
              </fbt>
            )}
          </Layer>
        </ul>
      ) : (
        <LedgerLoading />
      )}
    </Card>
  );
}
