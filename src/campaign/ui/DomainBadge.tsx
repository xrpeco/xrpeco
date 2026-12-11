import { useShared } from '@void/react';
import { fbs } from 'fbtee';
import { Globe } from 'lucide-react';
import { useState } from 'react';
import * as v from 'valibot';
import { FetchError, fetch as fetchRoute } from 'void/client';
import { httpStatusText } from '../../lib/formatError.ts';
import type { SharedData } from '../../lib/shared.ts';
import useTask from '../../lib/useTask.ts';
import { Button } from '../../ui/Button.tsx';
import ErrorText from '../../ui/ErrorText.tsx';
import Input from '../../ui/Input.tsx';
import { accountSetDomainTx, domainCheck, isHost, tomlUrl } from '../../xrpl/domain.ts';
import { useSend } from '../../xrpl/send.ts';
import useLedger from '../../xrpl/useLedger.ts';
import { tomlNetwork } from '../../xrpl/xrpLedgerToml.ts';

const readCheck = async (account: string, fresh: number) => {
  try {
    // `fresh` only skips the browser's HTTP cache. The server keeps its answer for up to 10 minutes whatever the query,
    // so a flood of distinct URLs cannot multiply the toml fetches; a just-set domain can show the old verdict that long.
    const answer: unknown = await fetchRoute('/api/domain', {
      query: { account, fresh: fresh ? String(fresh) : undefined },
      retry: 0,
    });

    return v.parse(domainCheck, answer);
  } catch (error) {
    if (error instanceof FetchError && error.status !== undefined) {
      throw new Error(
        fbs(
          ['Could not check the domain. ', fbs.param('reason', httpStatusText(error.status))],
          'Domain badge: the domain check request failed; the param says why and what to do',
        ),
        { cause: error },
      );
    }

    throw error;
  }
};

export const useDomainCheck = (account: string) => {
  const [fresh, setFresh] = useState(0);
  const check = useLedger(() => readCheck(account, fresh), `${account}:${fresh}`);

  return { check, refresh: () => setFresh(Date.now()) };
};

// The ledger names the domain and the domain's xrp-ledger.toml names the account back: neither side alone can
// fake it, and our server only relays what both say. Anything short of that shows nothing: a missing or
// one-sided domain is the normal case for a box, not something to warn about.
export default function DomainBadge({
  check,
}: {
  check: ReturnType<typeof useDomainCheck>['check'];
}) {
  if (check.status !== 'ready' || check.data.status !== 'verified') {
    return null;
  }

  return (
    <a
      className="badge gap-1 badge-success focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      href={tomlUrl(check.data.domain)}
      rel="noreferrer"
      target="_blank"
    >
      <Globe aria-hidden className="size-3.5" />
      <fbt desc="Domain badge: verified">
        Verified domain: <fbt:param name="domain">{check.data.domain}</fbt:param>
      </fbt>
    </a>
  );
}

export function DomainSetup({ account, onSet }: { account: string; onSet: () => void }) {
  const { send } = useSend();
  const { error, pending, run } = useTask();
  const [domain, setDomain] = useState('');
  const host = domain.trim().toLowerCase();

  const setTo = (target: string) =>
    run(async () => {
      await send(accountSetDomainTx(account, target));
      onSet();
    });

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        setTo(host);
      }}
    >
      <p className="text-sm text-base-content/70">
        <fbt desc="Domain setup: how it works">
          Prove your organization runs this box. 1) Publish a file at
          https://your-domain/.well-known/xrp-ledger.toml containing the lines below. 2) Set the
          domain on this account (an AccountSet transaction). The badge turns green when both match.
        </fbt>
      </p>
      <pre
        aria-label={fbs(
          'Scrollable area',
          'Scroll region label: a wide table or row that scrolls sideways',
        )}
        className="overflow-x-auto rounded-box bg-base-200 p-3 text-xs"
        role="region"
        tabIndex={0}
      >
        {`[[ACCOUNTS]]\naddress = "${account}"\nnetwork = "${tomlNetwork(useShared<SharedData>().network)}"`}
      </pre>
      <div className="join w-full">
        <Input
          aria-label={fbs('Your domain, e.g. example.org', 'Domain setup: domain input')}
          className="join-item"
          onChange={(event) => setDomain(event.target.value)}
          placeholder="example.org"
          value={domain}
        />
        <Button className="join-item" disabled={pending || !isHost(host)} type="submit">
          {pending ? <span aria-hidden className="loading loading-xs loading-spinner" /> : null}
          <fbt desc="Domain setup: submit">Set domain</fbt>
        </Button>
      </div>
      <ErrorText error={error} />
    </form>
  );
}
